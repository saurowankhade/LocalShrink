import type { CompressionJobMeta, CompressionOptions, CompressionResult } from '../shared/types';
import { replaceFileExtension } from '../shared/format';
import { compressImage } from './imageCompressor';

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function canvasToPngUint8(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }
  const htmlCanvas = canvas as HTMLCanvasElement;
  const blob = await new Promise<Blob>((resolve, reject) => {
    htmlCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas PNG export failed'))),
      'image/png',
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Converts a PDF (page 1) to JPG/PNG/WebP locally using pdf.js, then passes the rendered
 * page through compressImage() so size limits, exact pixel dimensions, and min-size
 * boosting are all applied in a single pass.
 */
export async function convertPdfToImage(
  inputBytes: Uint8Array,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  workerSrc?: string,
  onProgress?: (stage: string, percent: number) => void,
): Promise<CompressionResult> {
  const targetMime: 'image/jpeg' | 'image/png' | 'image/webp' =
    options.targetMime === 'image/png' || options.targetMime === 'image/webp'
      ? options.targetMime
      : 'image/jpeg';
  const extLabel = targetMime.replace('image/', '').toUpperCase();

  onProgress?.(`Rendering PDF to ${extLabel}...`, 15);
  const pdfjs = await import('pdfjs-dist');
  if (workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  } else if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('assets/pdf.worker.mjs');
  }

  let pdf;
  try {
    const task = pdfjs.getDocument({
      data: new Uint8Array(inputBytes),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: false,
      isOffscreenCanvasSupported: false,
      verbosity: 0,
    });
    pdf = await task.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isEncrypted = /password|encrypt/i.test(msg);
    return {
      name: meta.name,
      mime: meta.mime,
      originalSize: inputBytes.length,
      compressedSize: inputBytes.length,
      strategy: isEncrypted ? 'skipped-encrypted' : 'pdf-to-image-failed',
      metLimit: false,
      skipped: true,
      warning: isEncrypted
        ? 'PDF is password-protected or encrypted; cannot convert to image without unlocking it.'
        : `Could not convert PDF to ${extLabel} (${msg}).`,
      bytes: inputBytes,
    };
  }

  try {
    const totalPages = pdf.numPages;
    const page = await pdf.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });

    // Render crisp source page (~158 DPI, capped at 2400 px long edge for safety)
    const longestBase = Math.max(baseVp.width, baseVp.height, 1);
    const scale = Math.min(2.2, Math.max(1.0, 2400 / longestBase));
    const vp = page.getViewport({ scale });

    const canvas: HTMLCanvasElement | OffscreenCanvas =
      typeof document !== 'undefined'
        ? (() => {
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(vp.width));
            c.height = Math.max(1, Math.round(vp.height));
            return c;
          })()
        : new OffscreenCanvas(Math.max(1, Math.round(vp.width)), Math.max(1, Math.round(vp.height)));

    const ctx = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) throw new Error('Could not acquire 2D canvas context.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await withTimeout(
      page.render({ canvasContext: ctx as any, viewport: vp }).promise,
      12_000,
      'PDF page 1 render',
    );
    const pngBytes = await canvasToPngUint8(canvas);
    page.cleanup();

    const baseName = replaceFileExtension(meta.name, 'image/png');
    const imgResult = await compressImage(
      pngBytes,
      { name: baseName, mime: 'image/png', size: pngBytes.length, width: canvas.width, height: canvas.height },
      {
        ...options,
        targetMime,
      },
      (stage, pct) => onProgress?.(stage, 40 + Math.round(pct * 0.6)),
    );

    const outName = replaceFileExtension(meta.name, imgResult.mime);
    const warnings: string[] = [];
    if (totalPages > 1) {
      warnings.push(`Converted page 1 of ${totalPages} from PDF to ${extLabel} (this field expects an image).`);
    }
    if (imgResult.warning) warnings.push(imgResult.warning);

    return {
      ...imgResult,
      name: outName,
      originalSize: inputBytes.length,
      strategy: `pdf→${extLabel.toLowerCase()}(${imgResult.strategy})`,
      skipped: false,
      warning: warnings.length > 0 ? warnings.join(' ') : undefined,
    };
  } finally {
    await pdf.destroy();
  }
}
