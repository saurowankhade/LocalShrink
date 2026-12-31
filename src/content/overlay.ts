import { describeConstraint, formatBytes, formatSavings } from '../shared/format';
import { PORTAL_PRESETS } from '../shared/presets';
import type { FileConstraint, SavedOverride } from '../shared/types';

export type OverlayTone = 'idle' | 'working' | 'success' | 'pass' | 'warning' | 'error';

export interface OverlayState {
  tone: OverlayTone;
  constraint: FileConstraint;
  stage?: string;
  percent?: number;
  title?: string;
  detail?: string;
  warning?: string;
  previewUrl?: string;
  canUndo?: boolean;
  canManualCompress?: boolean;
  hasOverride?: boolean;
}

export interface OverlayCallbacks {
  onUndo: () => void;
  onManualCompress: () => void;
  onSaveOverride: (override: Omit<SavedOverride, 'key' | 'updatedAt'>) => void;
  onClearOverride: () => void;
}

const STYLES = `
:host {
  all: initial;
  display: inline-flex;
  align-items: center;
  vertical-align: middle;
  max-width: 100%;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  font-size: 12px;
  line-height: 1.35;
  color: #0f172a;
  box-sizing: border-box;
  margin: 2px 0 2px 8px;
}

:host(.ls-stacked) {
  display: flex;
  align-self: flex-start;
  margin: 4px 0 6px 0;
}

:host(.ls-fixed) {
  position: fixed;
  z-index: 2147483635;
  margin: 0;
  pointer-events: auto;
}

:host(.ls-hidden) {
  display: none;
}

* {
  box-sizing: border-box;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08);
  color: #0f172a;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
}

.pill:hover {
  border-color: #0f766e;
  box-shadow: 0 2px 8px rgba(15, 118, 110, 0.16);
}

.pill.quiet {
  opacity: 0.72;
  padding: 2px 7px;
}

.pill.quiet:hover {
  opacity: 1;
}

.pill.override {
  border-color: #93c5fd;
  background: #eff6ff;
}

.pill.working {
  border-color: #5eead4;
  background: #f0fdfa;
}

.pill.warning {
  border-color: #fcd34d;
  background: #fffbeb;
}

.pill.error {
  border-color: #fca5a5;
  background: #fef2f2;
}

.brand {
  font-weight: 600;
  color: #0f766e;
  letter-spacing: -0.01em;
  flex-shrink: 0;
}

.brand-icon {
  width: 13px;
  height: 13px;
  display: block;
  flex-shrink: 0;
}

.limit {
  color: #334155;
  overflow: hidden;
  text-overflow: ellipsis;
}

.floating-layer {
  position: fixed;
  z-index: 2147483640;
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: auto;
  max-width: min(304px, calc(100vw - 16px));
}

.floating-layer:empty {
  display: none;
}

.card {
  width: 296px;
  max-width: calc(100vw - 16px);
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card.success { border-color: #5eead4; background: #f0fdfa; }
.card.pass { border-color: #bbf7d0; background: #f0fdf4; }
.card.warning { border-color: #fcd34d; background: #fffbeb; }
.card.error { border-color: #fca5a5; background: #fef2f2; }

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.title {
  font-size: 12px;
  font-weight: 600;
  color: #0f172a;
}

.detail {
  font-size: 11px;
  color: #334155;
  margin-top: 2px;
}

.warn-text {
  font-size: 11px;
  color: #92400e;
  background: rgba(254, 243, 199, 0.85);
  border: 1px solid #fde68a;
  border-radius: 6px;
  padding: 5px 7px;
}

.icon-btn {
  border: none;
  background: transparent;
  color: #64748b;
  cursor: pointer;
  padding: 0 3px;
  font-size: 15px;
  line-height: 1;
  border-radius: 4px;
}
.icon-btn:hover { color: #0f172a; background: rgba(15, 23, 42, 0.06); }

.progress-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #0f766e, #14b8a6);
  border-radius: 999px;
  transition: width 0.2s ease;
}

.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.btn {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  font-size: 11px;
  font-weight: 500;
  padding: 4px 9px;
  border-radius: 6px;
  cursor: pointer;
}

.btn:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.btn.primary {
  background: #0f766e;
  border-color: #0f766e;
  color: #ffffff;
}

.btn.primary:hover {
  background: #0d9488;
  border-color: #0d9488;
}

.btn.danger {
  color: #b91c1c;
  border-color: #fecaca;
}

.field-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

label.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 10px;
  color: #475569;
  font-weight: 500;
}

label.field input {
  width: 100%;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 4px 6px;
  font-size: 11px;
  color: #0f172a;
  background: #ffffff;
  outline: none;
}

label.field input:focus {
  border-color: #0f766e;
  box-shadow: 0 0 0 2px rgba(13, 148, 136, 0.15);
}

.meta-note {
  font-size: 10px;
  color: #64748b;
}

.preview-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.thumb {
  width: 44px;
  height: 44px;
  object-fit: contain;
  border-radius: 6px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  flex-shrink: 0;
}

.preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.preset-chip {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #334155;
  font-size: 10px;
  font-weight: 500;
  padding: 3px 7px;
  border-radius: 999px;
  cursor: pointer;
}

.preset-chip:hover {
  border-color: #0f766e;
  color: #0f766e;
  background: #f0fdfa;
}
`;

const UNSAFE_INLINE_PARENTS = new Set(['HTML', 'HEAD', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'COLGROUP']);

function rectsOverlap(a: DOMRect, b: DOMRect, pad = 2): boolean {
  return !(
    a.right + pad <= b.left ||
    a.left - pad >= b.right ||
    a.bottom + pad <= b.top ||
    a.top - pad >= b.bottom
  );
}

export class InputOverlay {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private pillEl: HTMLButtonElement | null = null;
  private floatingLayer: HTMLDivElement;
  private anchor: HTMLElement;
  private state: OverlayState;
  private callbacks: OverlayCallbacks;
  private editorOpen = false;
  private isFixedMode = false;
  private statusDismissTimer: number | null = null;
  private rafPending = false;
  private destroyed = false;
  private onOutsidePointerDown: (e: PointerEvent) => void;

  constructor(anchor: HTMLElement, initial: OverlayState, callbacks: OverlayCallbacks) {
    this.anchor = anchor;
    this.state = initial;
    this.callbacks = callbacks;

    this.host = document.createElement('div');
    this.host.setAttribute('data-localshrink-host', '1');
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = STYLES;
    this.shadow.appendChild(style);

    this.floatingLayer = document.createElement('div');
    this.floatingLayer.className = 'floating-layer';

    this.onOutsidePointerDown = (e: PointerEvent) => {
      if (!this.editorOpen || this.destroyed) return;
      const path = e.composedPath();
      if (!path.includes(this.host)) {
        this.editorOpen = false;
        this.render();
        this.updatePosition();
      }
    };
    document.addEventListener('pointerdown', this.onOutsidePointerDown, true);

    this.mountHost();
    this.render();
    this.updatePosition();
  }

  private getInsertionTarget(): HTMLElement {
    // Avoid placing the pill inside a wrapping <label> so clicking the pill never opens the file picker
    if (this.anchor.tagName === 'INPUT' && this.anchor.parentElement?.tagName === 'LABEL') {
      return this.anchor.parentElement;
    }
    return this.anchor;
  }

  private mountHost() {
    const target = this.getInsertionTarget();
    const parent = target.parentElement;
    const targetStyle = getComputedStyle(target);
    const parentStyle = parent ? getComputedStyle(parent) : null;

    const canInline =
      Boolean(parent) &&
      !UNSAFE_INLINE_PARENTS.has(parent!.tagName) &&
      !parentStyle!.display.includes('grid') &&
      targetStyle.position !== 'absolute' &&
      targetStyle.position !== 'fixed';

    if (canInline && parent) {
      this.isFixedMode = false;
      this.host.classList.remove('ls-fixed');
      this.host.style.left = '';
      this.host.style.top = '';
      if (target.nextElementSibling !== this.host) {
        target.insertAdjacentElement('afterend', this.host);
      }

      // Check whether the pill should stack cleanly beneath the input instead of beside it
      const parentRect = parent.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const isColFlex =
        parentStyle!.display.includes('flex') && parentStyle!.flexDirection.startsWith('column');
      const tightWidth =
        targetRect.width > 0 && parentRect.width > 0 && parentRect.right - targetRect.right < 150;
      if (isColFlex || tightWidth || targetStyle.display === 'block') {
        this.host.classList.add('ls-stacked');
      } else {
        this.host.classList.remove('ls-stacked');
      }
    } else {
      this.isFixedMode = true;
      this.host.classList.remove('ls-stacked');
      this.host.classList.add('ls-fixed');
      if (this.host.parentElement !== document.documentElement) {
        document.documentElement.appendChild(this.host);
      }
    }
  }

  setAnchor(anchor: HTMLElement) {
    const changed = this.anchor !== anchor;
    this.anchor = anchor;
    if (changed || !this.host.isConnected) {
      this.mountHost();
    } else if (!this.isFixedMode) {
      this.updateInlineFlowClass();
    }
    this.updatePosition();
  }

  private updateInlineFlowClass() {
    const target = this.getInsertionTarget();
    const parent = target.parentElement;
    if (!parent) return;
    const parentStyle = getComputedStyle(parent);
    const targetStyle = getComputedStyle(target);
    const parentRect = parent.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const isColFlex =
      parentStyle.display.includes('flex') && parentStyle.flexDirection.startsWith('column');
    const tightWidth =
      targetRect.width > 0 && parentRect.width > 0 && parentRect.right - targetRect.right < 150;
    if (isColFlex || tightWidth || targetStyle.display === 'block') {
      this.host.classList.add('ls-stacked');
    } else {
      this.host.classList.remove('ls-stacked');
    }
  }

  update(patch: Partial<OverlayState>, autoDismissMs?: number) {
    if (this.destroyed) return;
    if (this.statusDismissTimer !== null) {
      window.clearTimeout(this.statusDismissTimer);
      this.statusDismissTimer = null;
    }
    this.state = { ...this.state, ...patch };
    this.render();
    this.updatePosition();

    if (autoDismissMs && autoDismissMs > 0) {
      this.statusDismissTimer = window.setTimeout(() => {
        if (!this.destroyed && this.state.tone === 'pass') {
          this.state = { ...this.state, tone: 'idle', title: undefined, detail: undefined };
          this.render();
          this.updatePosition();
        }
      }, autoDismissMs);
    }
  }

  schedulePositionUpdate() {
    if (this.rafPending || this.destroyed) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      if (!this.isFixedMode) {
        this.updateInlineFlowClass();
      }
      this.updatePosition();
    });
  }

  private findSafeFixedPillCoords(rect: DOMRect, pillW: number, pillH: number): { left: number; top: number } {
    const margin = 8;
    const otherRects: DOMRect[] = [];
    document.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((el) => {
      if (el === this.anchor || !el.isConnected) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) otherRects.push(r);
    });

    const candidates: Array<{ left: number; top: number }> = [
      // 1. Right side, vertically centered (never covers inputs stacked below!)
      { left: rect.right + 8, top: rect.top + (rect.height - pillH) / 2 },
      // 2. Top-right corner just above the anchor
      { left: Math.max(margin, rect.right - pillW), top: rect.top - pillH - 4 },
      // 3. Top-left just above the anchor
      { left: rect.left, top: rect.top - pillH - 4 },
      // 4. Below anchor (last resort only when nothing sits below)
      { left: rect.left, top: rect.bottom + 4 },
    ];

    for (const c of candidates) {
      const clampedLeft = Math.min(Math.max(margin, c.left), Math.max(margin, window.innerWidth - pillW - margin));
      const clampedTop = Math.min(Math.max(margin, c.top), Math.max(margin, window.innerHeight - pillH - margin));
      const box = new DOMRect(clampedLeft, clampedTop, pillW, pillH);
      const hitsOther = otherRects.some((r) => rectsOverlap(box, r));
      if (!hitsOther) {
        return { left: clampedLeft, top: clampedTop };
      }
    }

    return {
      left: Math.min(Math.max(margin, rect.right - pillW), Math.max(margin, window.innerWidth - pillW - margin)),
      top: Math.max(margin, rect.top - pillH - 4),
    };
  }

  private updatePosition() {
    if (this.destroyed) return;
    if (!this.anchor.isConnected) {
      this.host.classList.add('ls-hidden');
      this.floatingLayer.style.display = 'none';
      return;
    }

    const rect = this.anchor.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0;
    if (!visible) {
      this.host.classList.add('ls-hidden');
      this.floatingLayer.style.display = 'none';
      return;
    }

    this.host.classList.remove('ls-hidden');

    if (this.isFixedMode) {
      const inViewport =
        rect.bottom > -20 &&
        rect.top < window.innerHeight + 20 &&
        rect.right > -20 &&
        rect.left < window.innerWidth + 20;
      if (!inViewport) {
        this.host.classList.add('ls-hidden');
        this.floatingLayer.style.display = 'none';
        return;
      }
      const pillRect = this.pillEl?.getBoundingClientRect();
      const pillW = pillRect?.width || 160;
      const pillH = pillRect?.height || 24;
      const pos = this.findSafeFixedPillCoords(rect, pillW, pillH);
      this.host.style.left = `${Math.round(pos.left)}px`;
      this.host.style.top = `${Math.round(pos.top)}px`;
    }

    // Position the floating status/editor card relative to the pill so it never shifts layout
    if (this.floatingLayer.childElementCount === 0) {
      this.floatingLayer.style.display = 'none';
      return;
    }

    this.floatingLayer.style.display = 'flex';
    const anchorPillRect = (this.pillEl || this.host).getBoundingClientRect();
    const cardW = Math.min(300, window.innerWidth - 16);
    const layerRect = this.floatingLayer.getBoundingClientRect();
    const cardH = layerRect.height || 140;
    const margin = 8;

    let left = anchorPillRect.left;
    let top = anchorPillRect.bottom + 6;

    // Prefer opening to the right of the pill when horizontal room exists (keeps column below clear!)
    if (window.innerWidth - anchorPillRect.right >= cardW + 16) {
      left = anchorPillRect.right + 8;
      top = Math.min(Math.max(margin, anchorPillRect.top), Math.max(margin, window.innerHeight - cardH - margin));
    } else {
      left = Math.min(Math.max(margin, left), Math.max(margin, window.innerWidth - cardW - margin));
      if (top + cardH > window.innerHeight - margin) {
        top = Math.max(margin, anchorPillRect.top - cardH - 6);
      }
    }

    this.floatingLayer.style.left = `${Math.round(left)}px`;
    this.floatingLayer.style.top = `${Math.round(top)}px`;
  }

  private render() {
    // Keep <style> and replace only pill + floating layer content
    while (this.shadow.childNodes.length > 1) {
      this.shadow.removeChild(this.shadow.lastChild!);
    }
    this.floatingLayer.innerHTML = '';

    const c = this.state.constraint;
    const hasRule = c.source !== 'none';

    const pill = document.createElement('button');
    pill.type = 'button';
    const pillClasses = ['pill'];
    if (!hasRule && this.state.tone === 'idle') pillClasses.push('quiet');
    if (c.source === 'override') pillClasses.push('override');
    if (this.state.tone === 'working') pillClasses.push('working');
    if (this.state.tone === 'warning') pillClasses.push('warning');
    if (this.state.tone === 'error') pillClasses.push('error');
    pill.className = pillClasses.join(' ');
    pill.setAttribute('data-sc-pill', '1');
    pill.title = 'LocalShrink - Click to adjust upload limit or compress manually';

    const iconWrap = document.createElement('span');
    iconWrap.innerHTML =
      '<svg class="brand-icon" viewBox="0 0 128 128" aria-hidden="true">' +
      '<rect x="4" y="4" width="120" height="120" rx="28" fill="#0f766e"/>' +
      '<path d="M44 33 L64 47 L84 33" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<rect x="31" y="59" width="66" height="10" rx="5" fill="#ccfbf1"/>' +
      '<path d="M44 95 L64 81 L84 95" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';
    pill.appendChild(iconWrap.firstChild!);

    const brand = document.createElement('span');
    brand.className = 'brand';
    brand.textContent = hasRule ? 'LS' : 'LocalShrink';
    pill.appendChild(brand);

    const limit = document.createElement('span');
    limit.className = 'limit';
    if (this.state.tone === 'working') {
      limit.textContent = this.state.stage || 'Compressing...';
    } else if (hasRule) {
      limit.textContent = describeConstraint(c);
    } else {
      limit.textContent = 'Set limit';
    }
    pill.appendChild(limit);

    pill.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.editorOpen = !this.editorOpen;
      this.render();
      this.updatePosition();
    });

    this.pillEl = pill;
    this.shadow.appendChild(pill);

    // Status card (when active)
    if (this.state.tone !== 'idle') {
      const card = document.createElement('div');
      card.className = `card ${this.state.tone}`;
      card.setAttribute('data-sc-status', this.state.tone);

      const head = document.createElement('div');
      head.className = 'card-head';

      const leftWrap = document.createElement('div');
      leftWrap.className = this.state.previewUrl ? 'preview-row' : '';

      if (this.state.previewUrl) {
        const img = document.createElement('img');
        img.className = 'thumb';
        img.src = this.state.previewUrl;
        img.alt = 'Compressed preview';
        leftWrap.appendChild(img);
      }

      const textWrap = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'title';
      title.textContent =
        this.state.title ||
        (this.state.tone === 'working' ? this.state.stage || 'Compressing locally...' : '');
      textWrap.appendChild(title);

      if (this.state.detail) {
        const detail = document.createElement('div');
        detail.className = 'detail';
        detail.textContent = this.state.detail;
        textWrap.appendChild(detail);
      }

      leftWrap.appendChild(textWrap);
      head.appendChild(leftWrap);

      if (this.state.tone !== 'working') {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'icon-btn';
        closeBtn.textContent = '×';
        closeBtn.title = 'Dismiss';
        closeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.state = {
            ...this.state,
            tone: 'idle',
            title: undefined,
            detail: undefined,
            warning: undefined,
          };
          this.render();
          this.updatePosition();
        });
        head.appendChild(closeBtn);
      }

      card.appendChild(head);

      if (this.state.tone === 'working') {
        const track = document.createElement('div');
        track.className = 'progress-track';
        const fill = document.createElement('div');
        fill.className = 'progress-fill';
        fill.style.width = `${Math.max(4, Math.min(100, this.state.percent ?? 10))}%`;
        track.appendChild(fill);
        card.appendChild(track);
      }

      if (this.state.warning) {
        const warn = document.createElement('div');
        warn.className = 'warn-text';
        warn.textContent = this.state.warning;
        card.appendChild(warn);
      }

      if (this.state.canUndo || this.state.canManualCompress) {
        const actions = document.createElement('div');
        actions.className = 'actions';
        if (this.state.canUndo) {
          const undoBtn = document.createElement('button');
          undoBtn.type = 'button';
          undoBtn.className = 'btn';
          undoBtn.setAttribute('data-sc-undo', '1');
          undoBtn.textContent = 'Restore original';
          undoBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.callbacks.onUndo();
          });
          actions.appendChild(undoBtn);
        }
        if (this.state.canManualCompress && this.state.tone !== 'working') {
          const manBtn = document.createElement('button');
          manBtn.type = 'button';
          manBtn.className = 'btn primary';
          manBtn.textContent = 'Compress now';
          manBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.callbacks.onManualCompress();
          });
          actions.appendChild(manBtn);
        }
        card.appendChild(actions);
      }

      this.floatingLayer.appendChild(card);
    }

    if (this.editorOpen) {
      this.floatingLayer.appendChild(this.buildEditorCard());
    }

    this.shadow.appendChild(this.floatingLayer);
  }

  private buildEditorCard(): HTMLDivElement {
    const c = this.state.constraint;
    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('data-sc-editor', '1');

    const head = document.createElement('div');
    head.className = 'card-head';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = 'Upload rule for this field';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.editorOpen = false;
      this.render();
      this.updatePosition();
    });
    head.append(title, closeBtn);
    card.appendChild(head);

    const presets = document.createElement('div');
    presets.className = 'preset-row';
    for (const preset of PORTAL_PRESETS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip';
      chip.textContent = preset.label;
      chip.title = preset.hint;
      chip.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onSaveOverride(preset.override);
        this.editorOpen = false;
        this.render();
        this.updatePosition();
      });
      presets.appendChild(chip);
    }
    card.appendChild(presets);

    const grid = document.createElement('div');
    grid.className = 'field-grid';

    const maxField = this.makeNumberField(
      'Max size (KB)',
      c.maxBytes ? String(Math.round(c.maxBytes / 1024)) : '',
      'e.g. 200',
    );
    const minField = this.makeNumberField(
      'Min size (KB)',
      c.minBytes ? String(Math.round(c.minBytes / 1024)) : '',
      'optional',
    );
    const wField = this.makeNumberField(
      'Width (px)',
      c.exactWidth ? String(c.exactWidth) : '',
      'optional',
    );
    const hField = this.makeNumberField(
      'Height (px)',
      c.exactHeight ? String(c.exactHeight) : '',
      'optional',
    );

    grid.append(maxField.label, minField.label, wField.label, hField.label);
    card.appendChild(grid);

    const note = document.createElement('div');
    note.className = 'meta-note';
    note.textContent =
      c.source === 'override'
        ? 'Using saved rule for this site.'
        : c.source === 'dom'
          ? 'Auto-detected from page text. Edit to override and remember.'
          : 'No rule found in page text. Set one to auto-compress on this site.';
    card.appendChild(note);

    const actions = document.createElement('div');
    actions.className = 'actions';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn primary';
    saveBtn.textContent = 'Save for site';
    saveBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const maxKb = Number.parseFloat(maxField.input.value);
      const minKb = Number.parseFloat(minField.input.value);
      const w = Number.parseInt(wField.input.value, 10);
      const h = Number.parseInt(hField.input.value, 10);
      this.callbacks.onSaveOverride({
        maxBytes: Number.isFinite(maxKb) && maxKb > 0 ? Math.round(maxKb * 1024) : undefined,
        minBytes: Number.isFinite(minKb) && minKb > 0 ? Math.round(minKb * 1024) : undefined,
        exactWidth: Number.isFinite(w) && w > 0 ? w : undefined,
        exactHeight: Number.isFinite(h) && h > 0 ? h : undefined,
      });
      this.editorOpen = false;
      this.render();
      this.updatePosition();
    });
    actions.appendChild(saveBtn);

    if (this.state.canManualCompress) {
      const compBtn = document.createElement('button');
      compBtn.type = 'button';
      compBtn.className = 'btn';
      compBtn.textContent = 'Compress selected';
      compBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.editorOpen = false;
        this.callbacks.onManualCompress();
      });
      actions.appendChild(compBtn);
    }

    if (this.state.hasOverride) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn danger';
      clearBtn.textContent = 'Reset';
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onClearOverride();
        this.editorOpen = false;
        this.render();
        this.updatePosition();
      });
      actions.appendChild(clearBtn);
    }

    card.appendChild(actions);
    return card;
  }

  private makeNumberField(text: string, value: string, placeholder: string) {
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = text;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.value = value;
    input.placeholder = placeholder;
    label.appendChild(input);
    return { label, input };
  }

  destroy() {
    this.destroyed = true;
    document.removeEventListener('pointerdown', this.onOutsidePointerDown, true);
    if (this.statusDismissTimer !== null) {
      window.clearTimeout(this.statusDismissTimer);
    }
    this.host.remove();
  }
}

export function formatSuccessSummary(original: number, compressed: number): string {
  return `${formatBytes(original)} -> ${formatBytes(compressed)} (${formatSavings(original, compressed)})`;
}
