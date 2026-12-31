import { parseSizeConstraints } from '../shared/sizeParser';
import type { FileConstraint, SavedOverride } from '../shared/types';

function readText(el: Element | null | undefined): string {
  if (!el) return '';
  return (el.textContent || '').replace(/\s+/g, ' ').trim();
}

function getExplicitAttrMaxBytes(input: HTMLInputElement): number | undefined {
  const candidates = [
    input.getAttribute('data-max-size'),
    input.getAttribute('data-maxsize'),
    input.getAttribute('data-max-file-size'),
    input.getAttribute('data-max-bytes'),
    input.getAttribute('data-file-size-limit'),
    input.getAttribute('max-size'),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const trimmed = raw.trim();
    // Numeric attribute: assume bytes if >= 1024, KB if smaller (common ASP.NET/jQuery pattern)
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const num = Number.parseFloat(trimmed);
      if (num > 0) {
        return num >= 1024 ? Math.round(num) : Math.round(num * 1024);
      }
    }
    const parsed = parseSizeConstraints(`max ${trimmed}`);
    if (parsed.maxBytes) return parsed.maxBytes;
  }
  return undefined;
}

export function getAssociatedLabel(input: HTMLInputElement): HTMLElement | null {
  if (input.id) {
    const escaped = CSS.escape(input.id);
    const byFor = document.querySelector<HTMLElement>(`label[for="${escaped}"]`);
    if (byFor) return byFor;
  }
  const wrapping = input.closest('label');
  if (wrapping) return wrapping;
  return null;
}

export function getInputLabelText(input: HTMLInputElement, index: number): string {
  const label = getAssociatedLabel(input);
  const labelText = readText(label);
  if (labelText) return labelText.slice(0, 60);

  const ariaLabel = input.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel.slice(0, 60);

  const row = input.closest('tr');
  if (row) {
    const firstCell = row.querySelector('th, td');
    const cellText = readText(firstCell);
    if (cellText && firstCell && !firstCell.contains(input)) {
      return cellText.slice(0, 60);
    }
  }

  const name = input.name || input.id;
  if (name) return name.slice(0, 60);

  return `File input #${index + 1}`;
}

/**
 * Generates a stable per-site key for storing manual overrides.
 */
export function getInputOverrideKey(input: HTMLInputElement, index: number): string {
  if (input.id) return `#${input.id}`;
  if (input.name) return `[name="${input.name}"]`;
  const path = location.pathname.replace(/\/+$/, '') || '/';
  return `${path}::input-${index}`;
}

/**
 * Collects ranked text scopes around an `<input type="file">`, ordered from
 * most specific (element attributes, label, aria-describedby, table cell)
 * to broader (row, field wrapper, fieldset) so nearby inputs never leak limits
 * into one another.
 */
function collectContextScopes(input: HTMLInputElement): string[] {
  const scopes: string[] = [];
  const push = (text: string) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 700) return;
    if (!scopes.includes(clean)) scopes.push(clean);
  };

  // Scope 0: Direct attributes on the input itself
  const attrParts = [
    input.getAttribute('title') || '',
    input.getAttribute('aria-label') || '',
    input.getAttribute('placeholder') || '',
    input.getAttribute('data-hint') || '',
    input.getAttribute('data-help') || '',
    input.getAttribute('data-error-size') || '',
  ].filter(Boolean);
  if (attrParts.length > 0) push(attrParts.join(' '));

  // Scope 1: aria-describedby & aria-labelledby elements
  const describedBy = [
    ...(input.getAttribute('aria-describedby') || '').split(/\s+/),
    ...(input.getAttribute('aria-labelledby') || '').split(/\s+/),
  ].filter(Boolean);
  if (describedBy.length > 0) {
    const text = describedBy
      .map((id) => readText(document.getElementById(id)))
      .filter(Boolean)
      .join(' ');
    push(text);
  }

  // Scope 2: Associated <label>
  const label = getAssociatedLabel(input);
  if (label) push(readText(label));

  // Scope 3: Immediate sibling helper text (e.g. <small>, <span class="hint">, <p>, <div>)
  const siblingTexts: string[] = [];
  for (const sib of [input.nextElementSibling, input.previousElementSibling]) {
    if (!sib) continue;
    // Skip LocalShrink's own injected pill host
    if (sib.hasAttribute('data-localshrink-host')) continue;
    // Don't pull text from a sibling that contains another file input
    if (sib.querySelector('input[type="file"]')) continue;
    const t = readText(sib);
    if (t && t.length <= 260) siblingTexts.push(t);
  }
  if (siblingTexts.length > 0) push(siblingTexts.join(' '));

  // Scope 4: Parent container / table cell / form group (stop before crossing into multi-input wrappers!)
  let current: HTMLElement | null = input.parentElement;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (current.tagName === 'BODY' || current.tagName === 'HTML' || current.tagName === 'FORM') {
      break;
    }
    const fileInputCount = current.querySelectorAll('input[type="file"]').length;
    if (fileInputCount > 1) break;

    const t = readText(current);
    if (t && t.length <= 500) {
      push(t);
    }
    // Prefer stopping after hitting a semantic field row or form-group
    if (current.tagName === 'TR' || current.tagName === 'FIELDSET') break;
    current = current.parentElement;
  }

  return scopes;
}

export function detectConstraintForInput(
  input: HTMLInputElement,
  override?: SavedOverride,
): FileConstraint {
  const accept = input.getAttribute('accept') || '';
  const attrMaxBytes = getExplicitAttrMaxBytes(input);
  const scopes = collectContextScopes(input);

  // Merge signals from most-specific scope outward; first scope that yields each
  // field wins so broader text never overrides a closer label/hint.
  let merged: FileConstraint = parseSizeConstraints('', accept, attrMaxBytes);

  for (const scopeText of scopes) {
    const parsed = parseSizeConstraints(scopeText, accept, attrMaxBytes);
    if (
      merged.maxBytes === undefined &&
      parsed.maxBytes !== undefined &&
      (merged.minBytes === undefined || parsed.maxBytes > merged.minBytes)
    ) {
      merged.maxBytes = parsed.maxBytes;
      if (
        merged.minBytes === undefined &&
        parsed.minBytes !== undefined &&
        parsed.minBytes < parsed.maxBytes
      ) {
        merged.minBytes = parsed.minBytes;
      }
      merged.sourceText = parsed.sourceText;
      merged.confidence = parsed.confidence;
      merged.source = 'dom';
    } else if (
      merged.minBytes === undefined &&
      parsed.minBytes !== undefined &&
      (merged.maxBytes === undefined || parsed.minBytes < merged.maxBytes)
    ) {
      merged.minBytes = parsed.minBytes;
      merged.source = 'dom';
      if (merged.confidence === 'low') merged.confidence = parsed.confidence;
    }

    if (merged.exactWidth === undefined && parsed.exactWidth !== undefined) {
      merged.exactWidth = parsed.exactWidth;
      merged.exactHeight = parsed.exactHeight;
      merged.source = 'dom';
      if (!merged.sourceText) merged.sourceText = parsed.sourceText;
    } else if (merged.maxWidth === undefined && parsed.maxWidth !== undefined) {
      merged.maxWidth = parsed.maxWidth;
      merged.maxHeight = parsed.maxHeight;
      merged.source = 'dom';
      if (!merged.sourceText) merged.sourceText = parsed.sourceText;
    }

    if (!merged.allowedTypes && parsed.allowedTypes) {
      merged.allowedTypes = parsed.allowedTypes;
      merged.allowedExtensions = parsed.allowedExtensions;
      merged.preferredMime = parsed.preferredMime;
      merged.source = 'dom';
    }

    // Stop early once we have max size + format (avoid over-scanning unrelated text)
    if (merged.maxBytes !== undefined && merged.allowedTypes && merged.exactWidth !== undefined) {
      break;
    }
  }

  // Apply user's saved per-site override on top
  if (override) {
    return {
      ...merged,
      maxBytes: override.maxBytes ?? merged.maxBytes,
      minBytes: override.minBytes ?? merged.minBytes,
      exactWidth: override.exactWidth ?? merged.exactWidth,
      exactHeight: override.exactHeight ?? merged.exactHeight,
      allowedTypes: override.allowedTypes ?? merged.allowedTypes,
      source: 'override',
      confidence: 'high',
    };
  }

  return merged;
}

/**
 * Finds the best visible anchor element for positioning the inline badge
 * (handles hidden `<input type="file">` styled via `<label>`).
 */
export function getAnchorElement(input: HTMLInputElement): HTMLElement {
  const rect = input.getBoundingClientRect();
  if (rect.width > 4 && rect.height > 4) return input;

  const label = getAssociatedLabel(input);
  if (label) {
    const lr = label.getBoundingClientRect();
    if (lr.width > 4 && lr.height > 4) return label;
  }

  let parent = input.parentElement;
  for (let i = 0; i < 3 && parent; i++) {
    const pr = parent.getBoundingClientRect();
    if (pr.width > 4 && pr.height > 4) return parent;
    parent = parent.parentElement;
  }
  return input;
}
