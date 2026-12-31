import { concatChunks, splitIntoChunks } from '../shared/base64';
import { evaluateFile, isImageMime, normalizeMime } from '../shared/evaluator';
import { formatBytes, formatSavings } from '../shared/format';
import type {
  CompressionJobMeta,
  CompressionOptions,
  CompressionProgress,
  CompressionResultMeta,
  ContentRequest,
  DetectedInputSummary,
  FileConstraint,
  SavedOverride,
} from '../shared/types';
import {
  detectConstraintForInput,
  getAnchorElement,
  getInputLabelText,
  getInputOverrideKey,
} from './domDetector';
import { formatSuccessSummary, InputOverlay } from './overlay';

interface TrackedInput {
  input: HTMLInputElement;
  index: number;
  key: string;
  label: string;
  constraint: FileConstraint;
  overlay: InputOverlay;
  originalFiles?: File[];
  previewUrl?: string;
  lastFile?: DetectedInputSummary['lastFile'];
  busy: boolean;
}

function revokePreview(entry: TrackedInput) {
  if (entry.previewUrl) {
    URL.revokeObjectURL(entry.previewUrl);
    entry.previewUrl = undefined;
  }
}

const tracked = new Map<HTMLInputElement, TrackedInput>();
const bypassNextChange = new WeakSet<HTMLInputElement>();
const bypassNextInput = new WeakSet<HTMLInputElement>();
const interceptingInputs = new WeakSet<HTMLInputElement>();

let siteEnabled = true;
let allowPdfRasterize = true;
let hostOverrides: Record<string, SavedOverride> = {};
let scanCounter = 0;

function getHost(): string {
  return location.hostname || location.host || 'local-file';
}

async function loadImageDimensions(file: File): Promise<{ width: number; height: number } | undefined> {
  const mime = normalizeMime(file);
  if (!isImageMime(mime)) return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dims;
  } catch {
    return undefined;
  }
}

async function sendToBackground<T = any>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage({ target: 'background', ...message }) as Promise<T>;
}

async function sendToOffscreen<T = any>(message: Record<string, unknown>): Promise<T> {
  return chrome.runtime.sendMessage({ target: 'offscreen', ...message }) as Promise<T>;
}

async function compressViaOffscreen(
  file: File,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  onProgress: (stage: string, percent: number) => void,
): Promise<{ file: File; resultMeta: CompressionResultMeta }> {
  // 1. Ensure offscreen document exists (only spun up when compression is actually needed!)
  const ensured = await sendToBackground<{ ok: boolean; error?: string }>({
    type: 'ENSURE_OFFSCREEN',
  });
  if (!ensured?.ok) {
    throw new Error(ensured?.error || 'Could not start local compressor.');
  }

  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  try {
    // 2. Upload file bytes in chunks
    onProgress('Reading file…', 5);
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const uploadChunks = splitIntoChunks(rawBytes);

    for (let i = 0; i < uploadChunks.length; i++) {
      const up = await sendToOffscreen<{ ok: boolean; error?: string }>({
        type: 'COMPRESS_UPLOAD_CHUNK',
        jobId,
        chunkIndex: i,
        totalChunks: uploadChunks.length,
        data: uploadChunks[i],
      });
      if (!up?.ok) {
        throw new Error(up?.error || 'Failed to transfer file to compressor.');
      }
    }

    // 3. Kick off async compression
    const start = await sendToOffscreen<{ ok: boolean; error?: string }>({
      type: 'COMPRESS_START',
      jobId,
      meta,
      options,
    });
    if (!start?.ok) {
      throw new Error(start?.error || 'Failed to start compression.');
    }

    // 4. Poll progress until finished
    let doneProgress: CompressionProgress | undefined;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      const res = await sendToOffscreen<{
        ok: boolean;
        progress?: CompressionProgress;
        error?: string;
      }>({
        type: 'COMPRESS_STATUS',
        jobId,
      });
      if (!res?.ok || !res.progress) {
        throw new Error(res?.error || 'Compression worker disconnected.');
      }
      onProgress(res.progress.stage, res.progress.percent);
      if (res.progress.status === 'done') {
        doneProgress = res.progress;
        break;
      }
      if (res.progress.status === 'error') {
        throw new Error(res.progress.error || 'Compression failed.');
      }
    }

    if (!doneProgress?.resultMeta || doneProgress.totalResultChunks === undefined) {
      throw new Error('Compression timed out.');
    }

    // 5. Download result chunks and assemble File
    const resultChunks: string[] = [];
    for (let i = 0; i < doneProgress.totalResultChunks; i++) {
      const dl = await sendToOffscreen<{ ok: boolean; data?: string; error?: string }>({
        type: 'COMPRESS_DOWNLOAD_CHUNK',
        jobId,
        chunkIndex: i,
      });
      if (!dl?.ok || dl.data === undefined) {
        throw new Error(dl?.error || 'Failed to retrieve compressed file.');
      }
      resultChunks.push(dl.data);
    }

    const outBytes = concatChunks(resultChunks);
    const outFile = new File([outBytes as BlobPart], doneProgress.resultMeta.name, {
      type: doneProgress.resultMeta.mime,
      lastModified: Date.now(),
    });
    return { file: outFile, resultMeta: doneProgress.resultMeta };
  } finally {
    sendToOffscreen({ type: 'COMPRESS_RELEASE', jobId }).catch(() => {});
  }
}

function replaceInputFiles(input: HTMLInputElement, files: File[]) {
  const dt = new DataTransfer();
  for (const f of files) {
    dt.items.add(f);
  }
  bypassNextInput.add(input);
  bypassNextChange.add(input);
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function redispatchChangeEvent(input: HTMLInputElement) {
  bypassNextInput.add(input);
  bypassNextChange.add(input);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function logHistory(meta: CompressionResultMeta) {
  sendToBackground({
    type: 'LOG_HISTORY',
    entry: {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      host: getHost(),
      fileName: meta.name,
      mime: meta.mime,
      originalSize: meta.originalSize,
      compressedSize: meta.compressedSize,
      strategy: meta.strategy,
      rasterized: meta.rasterized,
      metLimit: meta.metLimit,
    },
  }).catch(() => {});
}

async function processSelectedFiles(
  entry: TrackedInput,
  forceManual = false,
  interceptedEvent = false,
) {
  if (entry.busy) return;
  const input = entry.input;
  const files = input.files ? Array.from(input.files) : [];
  if (files.length === 0) return;

  // Refresh DOM detection right before evaluating in case the portal dynamically updated hint text
  entry.constraint = detectConstraintForInput(input, hostOverrides[entry.key]);

  entry.busy = true;
  try {
    const nextFiles: File[] = [];
    let anyModified = false;
    let anyBoosted = false;
    let totalOrig = 0;
    let totalOut = 0;
    const warnings: string[] = [];
    const passNotes: string[] = [];
    const warnUnderMin: string[] = [];

    for (const file of files) {
      const mime = normalizeMime(file);
      const dims = await loadImageDimensions(file);
      const evalRes = evaluateFile(
        { name: file.name, type: mime, size: file.size, width: dims?.width, height: dims?.height },
        entry.constraint,
      );

      // Zero-overhead pass-through unless user clicked manual compress
      if (!forceManual && evalRes.action === 'pass') {
        nextFiles.push(file);
        if (entry.constraint.source !== 'none') {
          passNotes.push(`${file.name} (${formatBytes(file.size)}) already fits`);
        }
        continue;
      }

      if (!forceManual && evalRes.action === 'warn-under-min') {
        nextFiles.push(file);
        warnUnderMin.push(evalRes.message);
        continue;
      }

      if (!forceManual && evalRes.action === 'unsupported') {
        nextFiles.push(file);
        warnings.push(evalRes.message);
        continue;
      }

      // Compression or size boost IS required (or explicitly requested manually)
      const isBoost = evalRes.action === 'boost';
      entry.overlay.update({
        tone: 'working',
        constraint: entry.constraint,
        stage: isBoost
          ? 'Adjusting size to meet minimum...'
          : evalRes.action === 'compress'
            ? `Fixing ${evalRes.reasons[0]}...`
            : 'Compressing...',
        title: isBoost ? `Adjusting ${file.name}...` : `Compressing ${file.name}...`,
        detail: evalRes.action === 'compress' || isBoost ? evalRes.message : 'Applying local optimization',
        percent: 5,
        canUndo: false,
        canManualCompress: false,
      });

      const options: CompressionOptions = {
        maxBytes: entry.constraint.maxBytes,
        minBytes: entry.constraint.minBytes,
        targetMime: evalRes.targetMime,
        targetWidth: evalRes.targetWidth ?? entry.constraint.exactWidth ?? entry.constraint.maxWidth,
        targetHeight:
          evalRes.targetHeight ?? entry.constraint.exactHeight ?? entry.constraint.maxHeight,
        exactDimensions: Boolean(entry.constraint.exactWidth && entry.constraint.exactHeight),
        allowRasterize: allowPdfRasterize,
        manualQuality: forceManual && !entry.constraint.maxBytes ? 0.72 : undefined,
      };

      const { file: outFile, resultMeta } = await compressViaOffscreen(
        file,
        {
          name: file.name,
          mime,
          size: file.size,
          width: dims?.width,
          height: dims?.height,
        },
        options,
        (stage, percent) => {
          entry.overlay.update({ tone: 'working', stage, percent });
        },
      );

      totalOrig += resultMeta.originalSize;
      totalOut += resultMeta.compressedSize;

      if (resultMeta.warning) warnings.push(resultMeta.warning);

      // Only replace when actually modified/smaller (or boosted to meet min)
      if (!resultMeta.skipped) {
        nextFiles.push(outFile);
        anyModified = true;
        if (resultMeta.compressedSize > resultMeta.originalSize) anyBoosted = true;
        logHistory(resultMeta);
      } else {
        nextFiles.push(file);
      }
    }

    if (anyModified) {
      entry.originalFiles = files;
      revokePreview(entry);
      const firstOut = nextFiles[0];
      if (firstOut && firstOut.type.startsWith('image/')) {
        entry.previewUrl = URL.createObjectURL(firstOut);
      }
      replaceInputFiles(input, nextFiles);
      const summary = formatSuccessSummary(totalOrig, totalOut);
      const firstInMime = files[0] ? normalizeMime(files[0]) : '';
      const extraMeta =
        firstOut && firstOut.type === 'application/pdf' && firstInMime.startsWith('image/')
          ? 'Converted image -> PDF locally.'
          : firstOut && firstOut.type.startsWith('image/') && firstInMime === 'application/pdf'
            ? `Converted PDF -> ${firstOut.type.replace('image/', '').toUpperCase()} locally.`
            : anyBoosted
              ? 'Adjusted locally to meet the required size range.'
              : 'Ready to upload (processed 100% locally).';
      entry.lastFile = {
        name: firstOut?.name || files[0].name,
        originalSize: totalOrig,
        compressedSize: totalOut,
        status:
          firstOut && firstOut.type === 'application/pdf' && firstInMime.startsWith('image/')
            ? `Converted -> PDF (${formatBytes(totalOut)})`
            : firstOut && firstOut.type.startsWith('image/') && firstInMime === 'application/pdf'
              ? `Converted -> ${firstOut.type.replace('image/', '').toUpperCase()} (${formatBytes(totalOut)})`
              : anyBoosted
                ? `Increased size (${formatBytes(totalOut)})`
                : `Compressed ${formatSavings(totalOrig, totalOut)}`,
      };
      entry.overlay.update({
        tone: 'success',
        constraint: entry.constraint,
        title:
          firstOut &&
          firstInMime !== firstOut.type &&
          (firstOut.type === 'application/pdf' || firstInMime === 'application/pdf')
            ? `Converted · ${summary}`
            : anyBoosted
              ? `Adjusted size · ${summary}`
              : `Compressed · ${summary}`,
        detail: extraMeta,
        warning: warnings.length > 0 ? warnings.join(' ') : undefined,
        previewUrl: entry.previewUrl,
        canUndo: true,
        canManualCompress: false,
      });
    } else if (warnUnderMin.length > 0) {
      entry.lastFile = {
        name: files[0].name,
        originalSize: files[0].size,
        status: 'Below minimum size',
      };
      if (interceptedEvent) redispatchChangeEvent(input);
      entry.overlay.update({
        tone: 'warning',
        constraint: entry.constraint,
        title: 'File is below minimum size',
        detail: warnUnderMin.join(' '),
        warning: undefined,
        canUndo: false,
        canManualCompress: false,
      });
    } else if (warnings.length > 0) {
      entry.lastFile = {
        name: files[0].name,
        originalSize: files[0].size,
        status: 'Needs attention',
      };
      if (interceptedEvent) redispatchChangeEvent(input);
      entry.overlay.update({
        tone: 'warning',
        constraint: entry.constraint,
        title: 'Could not optimize automatically',
        detail: warnings.join(' '),
        canUndo: false,
        canManualCompress: false,
      });
    } else {
      // Pure pass-through: keep original File object untouched (re-dispatch only if we paused the event to inspect dimensions).
      entry.lastFile = {
        name: files[0].name,
        originalSize: files[0].size,
        status: 'Already fits (untouched)',
      };
      if (interceptedEvent) redispatchChangeEvent(input);
      if (passNotes.length > 0) {
        entry.overlay.update(
          {
            tone: 'pass',
            constraint: entry.constraint,
            title: 'Already meets limit — untouched',
            detail: passNotes.join('; '),
            warning: undefined,
            canUndo: false,
            canManualCompress: true,
          },
          4000,
        );
      } else {
        entry.overlay.update({
          tone: 'idle',
          constraint: entry.constraint,
          canManualCompress: true,
        });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Always restore original flow so we never leave the upload form stuck!
    if (interceptedEvent) {
      try {
        redispatchChangeEvent(input);
      } catch {
        // ignore
      }
    }
    entry.overlay.update({
      tone: 'error',
      constraint: entry.constraint,
      title: 'Compression failed — original kept',
      detail: msg,
      canUndo: false,
      canManualCompress: true,
    });
  } finally {
    interceptingInputs.delete(input);
    entry.busy = false;
  }
}

function attachInput(input: HTMLInputElement) {
  if (tracked.has(input)) return;
  if (input.hasAttribute('webkitdirectory')) return;

  const index = scanCounter++;
  const key = getInputOverrideKey(input, index);
  const label = getInputLabelText(input, index);
  const constraint = detectConstraintForInput(input, hostOverrides[key]);
  const anchor = getAnchorElement(input);

  const entry: TrackedInput = {
    input,
    index,
    key,
    label,
    constraint,
    originalFiles: undefined,
    busy: false,
    overlay: null as unknown as InputOverlay,
  };

  entry.overlay = new InputOverlay(
    anchor,
    {
      tone: 'idle',
      constraint,
      hasOverride: Boolean(hostOverrides[key]),
      canManualCompress: Boolean(input.files && input.files.length > 0),
    },
    {
      onUndo: () => {
        if (!entry.originalFiles || entry.originalFiles.length === 0) return;
        const orig = entry.originalFiles;
        entry.originalFiles = undefined;
        revokePreview(entry);
        replaceInputFiles(entry.input, orig);
        entry.lastFile = {
          name: orig[0].name,
          originalSize: orig[0].size,
          status: 'Restored original',
        };
        entry.overlay.update({
          tone: 'idle',
          title: undefined,
          detail: undefined,
          warning: undefined,
          previewUrl: undefined,
          canUndo: false,
          canManualCompress: true,
        });
      },
      onManualCompress: () => {
        processSelectedFiles(entry, true);
      },
      onSaveOverride: async (partial) => {
        const override: SavedOverride = {
          key: entry.key,
          label: entry.label,
          ...partial,
          updatedAt: Date.now(),
        };
        hostOverrides[entry.key] = override;
        entry.constraint = detectConstraintForInput(entry.input, override);
        entry.overlay.update({
          constraint: entry.constraint,
          hasOverride: true,
        });
        await sendToBackground({
          type: 'SAVE_OVERRIDE',
          host: getHost(),
          override,
        });
        // If a file is already selected, re-check it against the new limit immediately!
        if (entry.input.files && entry.input.files.length > 0) {
          processSelectedFiles(entry, false);
        }
      },
      onClearOverride: async () => {
        delete hostOverrides[entry.key];
        entry.constraint = detectConstraintForInput(entry.input, undefined);
        entry.overlay.update({
          constraint: entry.constraint,
          hasOverride: false,
        });
        await sendToBackground({
          type: 'DELETE_OVERRIDE',
          host: getHost(),
          key: entry.key,
        });
      },
    },
  );

  tracked.set(input, entry);
}

function scanDom() {
  if (!siteEnabled) {
    for (const entry of tracked.values()) {
      revokePreview(entry);
      entry.overlay.destroy();
    }
    tracked.clear();
    return;
  }

  // Prune disconnected inputs
  for (const [el, entry] of tracked.entries()) {
    if (!el.isConnected) {
      revokePreview(entry);
      entry.overlay.destroy();
      tracked.delete(el);
    } else {
      entry.constraint = detectConstraintForInput(el, hostOverrides[entry.key]);
      entry.overlay.setAnchor(getAnchorElement(el));
      entry.overlay.update({
        constraint: entry.constraint,
        hasOverride: Boolean(hostOverrides[entry.key]),
      });
    }
  }

  const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
  for (const input of inputs) {
    attachInput(input);
  }
}

async function syncSettingsAndScan() {
  try {
    const res = await sendToBackground<{
      ok: boolean;
      state?: {
        hostEnabled: boolean;
        allowPdfRasterize: boolean;
        hostOverrides: Record<string, SavedOverride>;
      };
    }>({ type: 'GET_STATE', host: getHost() });

    if (res?.ok && res.state) {
      siteEnabled = res.state.hostEnabled;
      allowPdfRasterize = res.state.allowPdfRasterize;
      hostOverrides = res.state.hostOverrides || {};
    }
  } catch {
    // Keep defaults if background worker isn't ready yet
  }
  scanDom();
}

// Capture-phase listeners registered on `window` at `document_start`:
// fires BEFORE any page script listener (window capture, document capture, inline onchange, or bubble),
// so oversized files are intercepted, compressed, and swapped BEFORE a portal can trigger alert() or clear input.value!
window.addEventListener(
  'input',
  (event) => {
    if (!siteEnabled) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
    if (bypassNextInput.has(target)) {
      bypassNextInput.delete(target);
      return;
    }
    if (interceptingInputs.has(target)) {
      event.stopImmediatePropagation();
      event.stopPropagation();
      return;
    }
    const files = target.files ? Array.from(target.files) : [];
    if (files.length === 0) return;

    attachInput(target);
    const entry = tracked.get(target);
    if (!entry) return;
    entry.constraint = detectConstraintForInput(target, hostOverrides[entry.key]);

    const hasImages = files.some((f) => isImageMime(normalizeMime(f)));
    const needsDimCheck =
      entry.constraint.exactWidth !== undefined ||
      entry.constraint.exactHeight !== undefined ||
      entry.constraint.maxWidth !== undefined ||
      entry.constraint.maxHeight !== undefined;
    const maybeNeedsWork =
      (hasImages && needsDimCheck) ||
      files.some((f) => {
        const action = evaluateFile({ name: f.name, type: f.type, size: f.size }, entry.constraint).action;
        return action === 'compress' || action === 'boost';
      });
    if (maybeNeedsWork) {
      // Hold back premature `input` alerts; `change` right after will compress and re-dispatch both events.
      event.stopImmediatePropagation();
      event.stopPropagation();
    }
  },
  true,
);

window.addEventListener(
  'change',
  (event) => {
    if (!siteEnabled) return;
    const target = event.target;
    if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
    if (bypassNextChange.has(target)) {
      bypassNextChange.delete(target);
      return;
    }

    attachInput(target);
    const entry = tracked.get(target);
    if (!entry) return;

    const files = target.files ? Array.from(target.files) : [];
    if (files.length === 0) return;

    // Re-detect right now (fast DOM check)
    entry.constraint = detectConstraintForInput(target, hostOverrides[entry.key]);

    // Quick synchronous pass-through check whenever pixel dimensions don't need async decoding
    // so already-valid files don't even hit a microtask pause!
    const hasImages = files.some((f) => isImageMime(normalizeMime(f)));
    const needsDimCheck =
      entry.constraint.exactWidth !== undefined ||
      entry.constraint.exactHeight !== undefined ||
      entry.constraint.maxWidth !== undefined ||
      entry.constraint.maxHeight !== undefined;

    if (!hasImages || !needsDimCheck) {
      const results = files.map((f) =>
        evaluateFile({ name: f.name, type: f.type, size: f.size }, entry.constraint),
      );
      const needsWork = results.some((r) => r.action === 'compress' || r.action === 'boost');
      const underMin = results.find((r) => r.action === 'warn-under-min');
      if (!needsWork) {
        if (underMin) {
          entry.lastFile = {
            name: files[0].name,
            originalSize: files[0].size,
            status: 'Below minimum size',
          };
          entry.overlay.update({
            tone: 'warning',
            constraint: entry.constraint,
            title: 'File is below minimum size',
            detail: underMin.message,
            canUndo: false,
            canManualCompress: false,
          });
        } else if (entry.constraint.source !== 'none') {
          entry.lastFile = {
            name: files[0].name,
            originalSize: files[0].size,
            status: 'Already fits (untouched)',
          };
          entry.overlay.update(
            {
              tone: 'pass',
              constraint: entry.constraint,
              title: 'Already meets limit - untouched',
              detail: `${files[0].name} (${formatBytes(files[0].size)}) passed through.`,
              canUndo: false,
              canManualCompress: true,
            },
            4000,
          );
        } else {
          entry.overlay.update({
            tone: 'idle',
            constraint: entry.constraint,
            canManualCompress: true,
          });
        }
        // Let the original change event pass straight through untouched!
        return;
      }
    }

    // Intercept BEFORE page validators can alert() or clear input.value
    interceptingInputs.add(target);
    event.stopImmediatePropagation();
    event.stopPropagation();
    processSelectedFiles(entry, false, true);
  },
  true,
);

// React to settings changes from popup without needing broad `tabs` permission
if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener(() => {
    syncSettingsAndScan();
  });
}

// Respond to popup queries for detected inputs on the current page
chrome.runtime.onMessage.addListener((message: ContentRequest, _sender, sendResponse) => {
  if (!message || message.target !== 'content') return false;
  if (message.type === 'LIST_INPUTS') {
    const list: DetectedInputSummary[] = [...tracked.values()].map((e) => ({
      id: e.key,
      label: e.label,
      accept: e.input.getAttribute('accept') || '',
      constraint: e.constraint,
      lastFile: e.lastFile,
    }));
    sendResponse({ ok: true, host: getHost(), enabled: siteEnabled, inputs: list });
    return false;
  }
  if (message.type === 'REFRESH_SETTINGS') {
    syncSettingsAndScan();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

// Watch dynamically added file inputs (SPAs, multi-step government forms)
let scanTimer: number | null = null;
let observerStarted = false;
function startDomIntegration() {
  if (!observerStarted && document.documentElement) {
    observerStarted = true;
    const observer = new MutationObserver(() => {
      if (scanTimer !== null) return;
      scanTimer = window.setTimeout(() => {
        scanTimer = null;
        scanDom();
      }, 250);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  syncSettingsAndScan();
}

// Keep floating cards / fixed pills anchored on scroll / resize
const repositionAll = () => {
  for (const entry of tracked.values()) {
    entry.overlay.schedulePositionUpdate();
  }
};
window.addEventListener('scroll', repositionAll, { passive: true, capture: true });
window.addEventListener('resize', repositionAll, { passive: true });

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startDomIntegration, { once: true });
} else {
  startDomIntegration();
}
