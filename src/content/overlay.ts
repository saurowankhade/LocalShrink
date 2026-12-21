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
  position: fixed;
  z-index: 2147483640;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  font-size: 12px;
  line-height: 1.4;
  color: #0f172a;
  pointer-events: none;
}

* {
  box-sizing: border-box;
}

.wrap {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  pointer-events: auto;
  max-width: 310px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
  color: #0f172a;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
}

.pill:hover {
  border-color: #0f766e;
  box-shadow: 0 3px 10px rgba(15, 118, 110, 0.14);
}

.pill.quiet {
  opacity: 0.55;
  padding: 3px 8px;
}

.pill.quiet:hover {
  opacity: 1;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #0d9488;
  flex-shrink: 0;
}

.pill.override .dot {
  background: #2563eb;
}

.pill.quiet .dot {
  background: #94a3b8;
}

.pill.working .dot {
  background: #0d9488;
  animation: pulse 0.9s infinite ease-in-out;
}

.pill.warning .dot {
  background: #d97706;
}

.pill.error .dot {
  background: #dc2626;
}

@keyframes pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.4); opacity: 0.5; }
}

.brand {
  font-weight: 600;
  color: #0f766e;
  letter-spacing: -0.01em;
}

.brand-icon {
  width: 14px;
  height: 14px;
  display: block;
  flex-shrink: 0;
}

.limit {
  color: #334155;
}

.card {
  width: 296px;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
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

export class InputOverlay {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private container: HTMLDivElement;
  private anchor: HTMLElement;
  private state: OverlayState;
  private callbacks: OverlayCallbacks;
  private editorOpen = false;
  private statusDismissTimer: number | null = null;
  private rafPending = false;
  private destroyed = false;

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

    this.container = document.createElement('div');
    this.container.className = 'wrap';
    this.shadow.appendChild(this.container);

    document.documentElement.appendChild(this.host);
    this.render();
    this.updatePosition();
  }

  setAnchor(anchor: HTMLElement) {
    this.anchor = anchor;
    this.updatePosition();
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
        if (!this.destroyed && (this.state.tone === 'pass' || this.state.tone === 'success')) {
          if (this.state.tone === 'pass') {
            this.state = { ...this.state, tone: 'idle', title: undefined, detail: undefined };
            this.render();
          }
        }
      }, autoDismissMs);
    }
  }

  schedulePositionUpdate() {
    if (this.rafPending || this.destroyed) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.updatePosition();
    });
  }

  private updatePosition() {
    if (this.destroyed) return;
    if (!this.anchor.isConnected) {
      this.host.style.display = 'none';
      return;
    }
    const rect = this.anchor.getBoundingClientRect();
    const inViewport =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > -20 &&
      rect.top < window.innerHeight + 20 &&
      rect.right > -20 &&
      rect.left < window.innerWidth + 20;

    if (!inViewport) {
      this.host.style.display = 'none';
      return;
    }

    this.host.style.display = 'block';
    const maxLeft = Math.max(8, window.innerWidth - 310);
    const left = Math.min(Math.max(8, rect.left), maxLeft);
    // Position just underneath the anchor (or above if near bottom viewport edge)
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow >= 44 ? rect.bottom + 4 : Math.max(8, rect.top - 30);
    this.host.style.left = `${Math.round(left)}px`;
    this.host.style.top = `${Math.round(top)}px`;
  }

  private render() {
    this.container.innerHTML = '';

    const c = this.state.constraint;
    const hasRule = c.source !== 'none';

    // Pill button (always lets user inspect/edit limits)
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
    pill.title = 'LocalShrink — Click to adjust upload limit or compress manually';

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
      limit.textContent = this.state.stage || 'Compressing…';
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

    this.container.appendChild(pill);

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
        (this.state.tone === 'working' ? this.state.stage || 'Compressing locally…' : '');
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

      this.container.appendChild(card);
    }

    // Override editor popover
    if (this.editorOpen) {
      this.container.appendChild(this.buildEditorCard());
    }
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
    if (this.statusDismissTimer !== null) {
      window.clearTimeout(this.statusDismissTimer);
    }
    this.host.remove();
  }
}

export function formatSuccessSummary(original: number, compressed: number): string {
  return `${formatBytes(original)} → ${formatBytes(compressed)} (${formatSavings(original, compressed)})`;
}
