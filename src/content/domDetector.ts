import { parseSizeConstraints } from '../shared/sizeParser';
import type { FileConstraint, SavedOverride } from '../shared/types';

function readText(el: Element | null | undefined): string {
  if (!el) return '';
  return (el.textContent || '').replace(/\s+/g, ' ').trim();
}

function parseNumericSizeAttr(raw: string | null, keyword: 'max' | 'min'): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number.parseFloat(trimmed);
    if (num > 0) {
      // Convention across ASP.NET/jQuery/Dropzone/FilePond: >= 1024 means bytes, < 1024 means KB
      return num >= 1024 ? Math.round(num) : Math.round(num * 1024);
    }
  }
  const parsed = parseSizeConstraints(`${keyword} ${trimmed}`);
  return keyword === 'max' ? parsed.maxBytes : parsed.minBytes;
}

function getExplicitAttrLimits(input: HTMLInputElement): {
  maxBytes?: number;
  minBytes?: number;
  maxWidth?: number;
  maxHeight?: number;
  exactWidth?: number;
  exactHeight?: number;
  acceptOverride?: string;
} {
  const maxAttrs = [
    'data-max-size',
    'data-maxsize',
    'data-max-file-size',
    'data-max-bytes',
    'data-file-size-limit',
    'data-max',
    'data-limit',
    'data-size-limit',
    'data-allowed-size',
    'data-val-filesize-max',
    'data-parsley-max-file-size',
    'data-rule-filesize',
    'data-bv-file-maxsize',
    'max-size',
  ];
  let maxBytes: number | undefined;
  for (const attr of maxAttrs) {
    maxBytes = parseNumericSizeAttr(input.getAttribute(attr), 'max');
    if (maxBytes !== undefined) break;
  }

  const minAttrs = [
    'data-min-size',
    'data-minsize',
    'data-min-file-size',
    'data-min-bytes',
    'data-min',
    'data-val-filesize-min',
    'data-bv-file-minsize',
    'min-size',
  ];
  let minBytes: number | undefined;
  for (const attr of minAttrs) {
    minBytes = parseNumericSizeAttr(input.getAttribute(attr), 'min');
    if (minBytes !== undefined) break;
  }

  const parsePx = (v: string | null) => {
    if (!v) return undefined;
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) && n >= 20 && n <= 8000 ? n : undefined;
  };

  const exactWidth = parsePx(input.getAttribute('data-exact-width') || input.getAttribute('data-width'));
  const exactHeight = parsePx(input.getAttribute('data-exact-height') || input.getAttribute('data-height'));
  const maxWidth = parsePx(input.getAttribute('data-max-width'));
  const maxHeight = parsePx(input.getAttribute('data-max-height'));
  const acceptOverride = input.getAttribute('data-accept') || undefined;

  return { maxBytes, minBytes, maxWidth, maxHeight, exactWidth, exactHeight, acceptOverride };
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

function isSafeContextSibling(el: Element | null | undefined): el is Element {
  if (!el) return false;
  if (el.hasAttribute('data-localshrink-host')) return false;
  if (el.querySelector('input[type="file"]')) return false;
  return true;
}

/**
 * Collects ranked text scopes around an `<input type="file">`, ordered from
 * most specific (element attributes, label, aria-describedby, table cell)
 * to broader (parent siblings, field wrapper, fieldset legend, section note)
 * so nearby inputs never leak limits into one another.
 */
function collectContextScopes(input: HTMLInputElement): string[] {
  const scopes: string[] = [];
  const push = (text: string, maxLen = 1400) => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > maxLen) return;
    if (!scopes.includes(clean)) scopes.push(clean);
  };

  // Scope 0: Direct attributes on the input itself (including Bootstrap/ASP.NET/validator attrs)
  const attrParts = [
    input.getAttribute('title') || '',
    input.getAttribute('aria-label') || '',
    input.getAttribute('placeholder') || '',
    input.getAttribute('data-hint') || '',
    input.getAttribute('data-help') || '',
    input.getAttribute('data-tooltip') || '',
    input.getAttribute('data-bs-original-title') || '',
    input.getAttribute('data-original-title') || '',
    input.getAttribute('data-bs-content') || '',
    input.getAttribute('data-content') || '',
    input.getAttribute('data-error-size') || '',
    input.getAttribute('data-err-msg') || '',
    input.getAttribute('data-error-msg') || '',
    input.getAttribute('data-val-filesize') || '',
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

  // Scope 2: Associated <label> (and its own title/sibling hint if wrapped)
  const label = getAssociatedLabel(input);
  if (label) {
    push([readText(label), label.getAttribute('title') || ''].filter(Boolean).join(' '));
  }

  // Scope 3: Immediate sibling helper text (skip LocalShrink pills & siblings holding another input)
  const siblingTexts: string[] = [];
  for (const sib of [input.previousElementSibling, input.nextElementSibling]) {
    if (!isSafeContextSibling(sib)) continue;
    const t = readText(sib);
    if (t && t.length <= 400) siblingTexts.push(t);
  }
  if (siblingTexts.length > 0) push(siblingTexts.join(' '));

  // Scope 4: Parent container / table cell / form group AND adjacent wrapper siblings
  // (covers Bootstrap/Tailwind/React forms where label/hint sits in a sibling div!)
  let current: HTMLElement | null = input.parentElement;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current.tagName === 'BODY' || current.tagName === 'HTML' || current.tagName === 'FORM') {
      break;
    }
    const fileInputCount = current.querySelectorAll('input[type="file"]').length;
    if (fileInputCount > 1) break;

    const t = readText(current);
    if (t) push(t);

    // Check immediate sibling of this single-input wrapper (e.g. label-row above input-row)
    const adjParts: string[] = [];
    for (const adj of [current.previousElementSibling, current.nextElementSibling]) {
      if (!isSafeContextSibling(adj)) continue;
      // Avoid absorbing a huge multi-section heading or unrelated button bar
      if (adj.tagName === 'SCRIPT' || adj.tagName === 'STYLE') continue;
      const at = readText(adj);
      if (at && at.length <= 360) adjParts.push(at);
    }
    if (adjParts.length > 0) push(adjParts.join(' '));

    if (current.tagName === 'TR' || current.tagName === 'FIELDSET') break;
    current = current.parentElement;
  }

  // Scope 5: Shared <fieldset><legend> or nearest table header / section heading fallback
  const fieldset = input.closest('fieldset');
  if (fieldset) {
    const legend = fieldset.querySelector('legend');
    if (legend) push(readText(legend), 400);
  }
  const table = input.closest('table');
  if (table) {
    const caption = table.querySelector('caption');
    if (caption) push(readText(caption), 400);
  }

  return scopes;
}

export function detectConstraintForInput(
  input: HTMLInputElement,
  override?: SavedOverride,
): FileConstraint {
  const attrs = getExplicitAttrLimits(input);
  const accept = input.getAttribute('accept') || attrs.acceptOverride || '';
  const scopes = collectContextScopes(input);

  // Merge signals from most-specific scope outward; first scope that yields each
  // field wins so broader text never overrides a closer label/hint.
  let merged: FileConstraint = parseSizeConstraints('', accept, attrs.maxBytes);
  if (attrs.minBytes !== undefined && (merged.maxBytes === undefined || attrs.minBytes < merged.maxBytes)) {
    merged.minBytes = attrs.minBytes;
    merged.source = 'dom';
    merged.confidence = 'high';
  }
  if (attrs.exactWidth && attrs.exactHeight) {
    merged.exactWidth = attrs.exactWidth;
    merged.exactHeight = attrs.exactHeight;
    merged.source = 'dom';
    merged.confidence = 'high';
  } else if (attrs.maxWidth && attrs.maxHeight) {
    merged.maxWidth = attrs.maxWidth;
    merged.maxHeight = attrs.maxHeight;
    merged.source = 'dom';
    merged.confidence = 'high';
  }

  for (const scopeText of scopes) {
    const parsed = parseSizeConstraints(scopeText, accept, attrs.maxBytes);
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

    // Stop early once we have max size + min/format + dims
    if (
      merged.maxBytes !== undefined &&
      merged.allowedTypes &&
      (merged.exactWidth !== undefined || merged.maxWidth !== undefined)
    ) {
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
