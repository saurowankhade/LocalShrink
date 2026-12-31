import { compressFileBytes } from '../compression/index';
import { normalizeMime } from '../shared/evaluator';
import { describeConstraint, formatBytes, formatSavings } from '../shared/format';
import type { DetectedInputSummary, HistoryEntry, SavedOverride } from '../shared/types';

const globalToggle = document.getElementById('global-toggle') as HTMLInputElement;
const extVersionEl = document.getElementById('ext-version') as HTMLElement | null;
const siteHostEl = document.getElementById('site-host') as HTMLElement;
const siteToggleBtn = document.getElementById('site-toggle-btn') as HTMLButtonElement;
const inputCountEl = document.getElementById('input-count') as HTMLElement;
const inputsListEl = document.getElementById('inputs-list') as HTMLElement;
const historyListEl = document.getElementById('history-list') as HTMLElement;
const rulesCountEl = document.getElementById('rules-count') as HTMLElement;
const rulesListEl = document.getElementById('rules-list') as HTMLElement;
const clearHistoryBtn = document.getElementById('clear-history') as HTMLButtonElement;
const rasterizeToggle = document.getElementById('rasterize-toggle') as HTMLInputElement;
const manualFileInput = document.getElementById('manual-file') as HTMLInputElement;
const manualLabel = document.getElementById('manual-label') as HTMLElement;
const manualTargetKb = document.getElementById('manual-target-kb') as HTMLInputElement;
const manualRunBtn = document.getElementById('manual-run-btn') as HTMLButtonElement;
const manualStatus = document.getElementById('manual-status') as HTMLElement;

let currentHost = '';
let currentHostEnabled = true;

async function sendBg<T = any>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }) as Promise<T>;
}

function renderInputs(inputs: DetectedInputSummary[]) {
  inputCountEl.textContent = String(inputs.length);
  if (inputs.length === 0) {
    inputsListEl.className = 'list empty-hint';
    inputsListEl.textContent = 'No file upload inputs detected on this page.';
    return;
  }

  inputsListEl.className = 'list';
  inputsListEl.innerHTML = '';
  for (const item of inputs) {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = item.label;
    const rule = document.createElement('span');
    rule.className = 'savings';
    rule.textContent = describeConstraint(item.constraint);
    top.append(title, rule);

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    meta.textContent = item.lastFile
      ? `${item.lastFile.name} · ${item.lastFile.status}`
      : item.constraint.source === 'override'
        ? 'Custom rule saved for this site'
        : item.constraint.source === 'dom'
          ? 'Auto-detected from DOM'
          : 'No limit detected (pass-through)';

    card.append(top, meta);
    inputsListEl.appendChild(card);
  }
}

function renderRules(overrides: Record<string, Record<string, SavedOverride>>) {
  const flat: Array<{ host: string; rule: SavedOverride }> = [];
  for (const [host, map] of Object.entries(overrides || {})) {
    for (const rule of Object.values(map || {})) {
      flat.push({ host, rule });
    }
  }
  rulesCountEl.textContent = String(flat.length);
  if (flat.length === 0) {
    rulesListEl.className = 'list empty-hint';
    rulesListEl.textContent = 'No custom rules saved yet.';
    return;
  }

  rulesListEl.className = 'list';
  rulesListEl.innerHTML = '';
  for (const { host, rule } of flat) {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = rule.label || rule.key;
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'del-btn';
    delBtn.textContent = 'Remove';
    delBtn.addEventListener('click', async () => {
      const updated = await sendBg<{
        ok: boolean;
        state?: { overrides: Record<string, Record<string, SavedOverride>> };
      }>({ type: 'DELETE_OVERRIDE', host, key: rule.key });
      if (updated?.state?.overrides) {
        renderRules(updated.state.overrides);
      }
    });
    top.append(title, delBtn);

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    meta.textContent = `${host} · ${describeConstraint({
      source: 'override',
      confidence: 'high',
      maxBytes: rule.maxBytes,
      minBytes: rule.minBytes,
      exactWidth: rule.exactWidth,
      exactHeight: rule.exactHeight,
      allowedTypes: rule.allowedTypes,
    })}`;
    card.append(top, meta);
    rulesListEl.appendChild(card);
  }
}

function renderHistory(history: HistoryEntry[]) {
  if (history.length === 0) {
    historyListEl.className = 'list empty-hint';
    historyListEl.textContent = 'No files compressed yet.';
    return;
  }
  historyListEl.className = 'list';
  historyListEl.innerHTML = '';
  for (const entry of history.slice(0, 8)) {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = entry.fileName;
    const savings = document.createElement('span');
    savings.className = 'savings';
    savings.textContent = formatSavings(entry.originalSize, entry.compressedSize);
    top.append(title, savings);

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    meta.textContent = `${formatBytes(entry.originalSize)} → ${formatBytes(entry.compressedSize)} · ${entry.host}${entry.rasterized ? ' · rasterized' : ''}`;

    card.append(top, meta);
    historyListEl.appendChild(card);
  }
}

function updateSiteButton() {
  if (!currentHost) {
    siteToggleBtn.disabled = true;
    siteToggleBtn.textContent = 'N/A';
    siteToggleBtn.classList.add('paused');
    return;
  }
  siteToggleBtn.disabled = false;
  if (currentHostEnabled && globalToggle.checked) {
    siteToggleBtn.textContent = 'Active';
    siteToggleBtn.classList.remove('paused');
  } else {
    siteToggleBtn.textContent = 'Paused';
    siteToggleBtn.classList.add('paused');
  }
}

async function init() {
  if (extVersionEl && typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    extVersionEl.textContent = `v${chrome.runtime.getManifest().version}`;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    try {
      currentHost = new URL(tab.url).hostname || '';
    } catch {
      currentHost = '';
    }
  }
  siteHostEl.textContent = currentHost || 'Restricted page';

  const res = await sendBg<{
    ok: boolean;
    state?: {
      enabled: boolean;
      allowPdfRasterize: boolean;
      hostEnabled: boolean;
      disabledHosts: string[];
      overrides: Record<string, Record<string, SavedOverride>>;
      history: HistoryEntry[];
    };
  }>({ type: 'GET_STATE', host: currentHost });

  if (res?.ok && res.state) {
    globalToggle.checked = res.state.enabled;
    rasterizeToggle.checked = res.state.allowPdfRasterize;
    currentHostEnabled = !res.state.disabledHosts.includes(currentHost);
    renderRules(res.state.overrides);
    renderHistory(res.state.history);
    updateSiteButton();
  }

  if (tab?.id !== undefined) {
    try {
      const pageRes = (await chrome.tabs.sendMessage(tab.id, {
        target: 'content',
        type: 'LIST_INPUTS',
      })) as { ok?: boolean; inputs?: DetectedInputSummary[] } | undefined;
      if (pageRes?.ok && Array.isArray(pageRes.inputs)) {
        renderInputs(pageRes.inputs);
      }
    } catch {
      renderInputs([]);
    }
  }
}

globalToggle.addEventListener('change', async () => {
  await sendBg({ type: 'SET_ENABLED', enabled: globalToggle.checked });
  updateSiteButton();
});

siteToggleBtn.addEventListener('click', async () => {
  if (!currentHost) return;
  currentHostEnabled = !currentHostEnabled;
  await sendBg({
    type: 'SET_HOST_ENABLED',
    host: currentHost,
    enabled: currentHostEnabled,
  });
  updateSiteButton();
});

rasterizeToggle.addEventListener('change', async () => {
  await sendBg({ type: 'SET_ALLOW_RASTERIZE', allow: rasterizeToggle.checked });
});

clearHistoryBtn.addEventListener('click', async () => {
  await sendBg({ type: 'CLEAR_HISTORY' });
  renderHistory([]);
});

manualFileInput.addEventListener('change', () => {
  const f = manualFileInput.files?.[0];
  if (f) {
    manualLabel.textContent = `${f.name} (${formatBytes(f.size)})`;
    manualRunBtn.disabled = false;
    manualStatus.className = 'status-line';
    manualStatus.textContent = '';
  } else {
    manualLabel.textContent = 'Choose PDF or image';
    manualRunBtn.disabled = true;
  }
});

manualRunBtn.addEventListener('click', async () => {
  const f = manualFileInput.files?.[0];
  if (!f) return;
  const maxKb = Number.parseFloat(manualTargetKb.value);
  const maxBytes = Number.isFinite(maxKb) && maxKb > 0 ? Math.round(maxKb * 1024) : undefined;

  manualRunBtn.disabled = true;
  manualStatus.className = 'status-line';
  manualStatus.textContent = 'Compressing locally…';

  try {
    const raw = new Uint8Array(await f.arrayBuffer());
    const result = await compressFileBytes(
      raw,
      { name: f.name, mime: normalizeMime(f), size: f.size },
      { maxBytes, allowRasterize: rasterizeToggle.checked },
      {
        pdfWorkerSrc: chrome.runtime.getURL('assets/pdf.worker.mjs'),
        onProgress: (stage, pct) => {
          manualStatus.textContent = `${stage} (${pct}%)`;
        },
      },
    );

    const blob = new Blob([result.bytes as BlobPart], { type: result.mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    const summary = `${formatBytes(result.originalSize)} → ${formatBytes(result.compressedSize)} (${formatSavings(result.originalSize, result.compressedSize)})`;
    manualStatus.textContent = result.warning ? `${summary} · ${result.warning}` : `Saved: ${summary}`;

    if (!result.skipped) {
      const logged = await sendBg<{ ok: boolean; state?: { history: HistoryEntry[] } }>({
        type: 'LOG_HISTORY',
        entry: {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          host: 'manual-popup',
          fileName: result.name,
          mime: result.mime,
          originalSize: result.originalSize,
          compressedSize: result.compressedSize,
          strategy: result.strategy,
          rasterized: result.rasterized,
          metLimit: result.metLimit,
        },
      });
      if (logged?.state?.history) renderHistory(logged.state.history);
    }
  } catch (err) {
    manualStatus.className = 'status-line error';
    manualStatus.textContent = err instanceof Error ? err.message : String(err);
  } finally {
    manualRunBtn.disabled = false;
  }
});

init();
