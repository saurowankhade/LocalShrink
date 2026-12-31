import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, type PDFDict, type PDFRef } from 'pdf-lib';
import type { CompressionJobMeta, CompressionOptions, CompressionResult } from '../shared/types';
import { safeTargetBytes } from '../shared/evaluator';
import { replaceFileExtension } from '../shared/format';
import { computeBoostTargetBytes, padPdfWithXmpMetadata } from './sizeBooster';

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function createCanvas(width: number, height: number, preferDom = false): AnyCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (preferDom && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function get2dContext(canvas: AnyCanvas): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) throw new Error('Could not acquire 2D canvas context.');
  return ctx;
}

async function canvasToJpeg(canvas: AnyCanvas, quality: number): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return new Uint8Array(await blob.arrayBuffer());
  }
  const htmlCanvas = canvas as HTMLCanvasElement;
  const blob = await new Promise<Blob>((resolve, reject) => {
    htmlCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas JPEG encoding failed'))),
      'image/jpeg',
      quality,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function getSingleFilterName(dict: PDFDict): PDFName | null {
  const filter = dict.lookup(PDFName.of('Filter'));
  if (filter instanceof PDFName) return filter;
  if (filter instanceof PDFArray && filter.size() === 1) {
    const first = filter.lookup(0);
    if (first instanceof PDFName) return first;
  }
  return null;
}

function isSimpleDctImage(dict: PDFDict): boolean {
  const subtype = dict.lookup(PDFName.of('Subtype'));
  if (subtype !== PDFName.of('Image')) return false;

  // Skip images with transparency masks, custom decode arrays, or decode params
  if (dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'))) return false;
  if (dict.get(PDFName.of('Decode')) || dict.get(PDFName.of('DecodeParms'))) return false;

  if (getSingleFilterName(dict) !== PDFName.of('DCTDecode')) return false;

  // Only recompress DeviceRGB / DeviceGray safely (skip DeviceCMYK / Indexed to avoid color shifts)
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs !== PDFName.of('DeviceRGB') && cs !== PDFName.of('DeviceGray')) return false;

  return true;
}

function isSimpleFlateImage(dict: PDFDict): { channels: 1 | 3; width: number; height: number } | null {
  if (dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) return null;
  if (dict.get(PDFName.of('SMask')) || dict.get(PDFName.of('Mask'))) return null;
  if (dict.get(PDFName.of('Decode')) || dict.get(PDFName.of('DecodeParms'))) return null;
  if (getSingleFilterName(dict) !== PDFName.of('FlateDecode')) return null;

  const bpc = dict.lookup(PDFName.of('BitsPerComponent'));
  if (!(bpc instanceof PDFNumber) || bpc.asNumber() !== 8) return null;

  const cs = dict.lookup(PDFName.of('ColorSpace'));
  const channels = cs === PDFName.of('DeviceRGB') ? 3 : cs === PDFName.of('DeviceGray') ? 1 : 0;
  if (channels === 0) return null;

  const wObj = dict.lookup(PDFName.of('Width'));
  const hObj = dict.lookup(PDFName.of('Height'));
  if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) return null;
  const width = wObj.asNumber();
  const height = hObj.asNumber();
  if (width < 32 || height < 32 || width > 12000 || height > 12000) return null;
  return { channels, width, height };
}

interface EmbeddedImageCandidate {
  ref: PDFRef;
  kind: 'dct' | 'flate';
  originalBytes: Uint8Array;
  originalWidth: number;
  originalHeight: number;
  channels?: 1 | 3;
}

async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function decodeCandidateToCanvas(
  c: EmbeddedImageCandidate,
  maxDim: number,
): Promise<{ canvas: AnyCanvas; width: number; height: number } | null> {
  if (c.kind === 'dct') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(new Blob([c.originalBytes as BlobPart], { type: 'image/jpeg' }));
      let width = bitmap.width;
      let height = bitmap.height;
      const longest = Math.max(width, height);
      if (longest > maxDim) {
        const scale = maxDim / longest;
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = createCanvas(width, height);
      const ctx = get2dContext(canvas);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, width, height);
      return { canvas, width, height };
    } catch {
      return null;
    } finally {
      bitmap?.close();
    }
  }

  // FlateDecode raw RGB/Gray pixels
  const raw = await inflateZlib(c.originalBytes);
  if (!raw || !c.channels) return null;
  const pixelCount = c.originalWidth * c.originalHeight;
  if (raw.length < pixelCount * c.channels) return null;

  const rgba = new Uint8ClampedArray(pixelCount * 4);
  if (c.channels === 3) {
    for (let i = 0, s = 0; i < pixelCount; i++, s += 3) {
      rgba[i * 4] = raw[s];
      rgba[i * 4 + 1] = raw[s + 1];
      rgba[i * 4 + 2] = raw[s + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      const g = raw[i];
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  }

  const srcCanvas = createCanvas(c.originalWidth, c.originalHeight);
  const srcCtx = get2dContext(srcCanvas);
  srcCtx.putImageData(new ImageData(rgba, c.originalWidth, c.originalHeight), 0, 0);

  let width = c.originalWidth;
  let height = c.originalHeight;
  const longest = Math.max(width, height);
  if (longest > maxDim) {
    const scale = maxDim / longest;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const dstCanvas = createCanvas(width, height);
    const dstCtx = get2dContext(dstCanvas);
    dstCtx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in dstCtx) dstCtx.imageSmoothingQuality = 'high';
    dstCtx.drawImage(srcCanvas as CanvasImageSource, 0, 0, width, height);
    return { canvas: dstCanvas, width, height };
  }
  return { canvas: srcCanvas, width, height };
}

async function recompressCandidate(
  c: EmbeddedImageCandidate,
  maxDim: number,
  quality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  const rendered = await decodeCandidateToCanvas(c, maxDim);
  if (!rendered) return null;
  const encoded = await canvasToJpeg(rendered.canvas, quality);
  return { bytes: encoded, width: rendered.width, height: rendered.height };
}

async function tier1OptimizePdf(
  inputBytes: Uint8Array,
  ceiling: number | undefined,
  onProgress?: (stage: string, percent: number) => void,
): Promise<{ bytes: Uint8Array; imagesRecompressed: number; strategy: string }> {
  onProgress?.('Inspecting PDF structure…', 15);
  const pdfDoc = await PDFDocument.load(inputBytes, {
    ignoreEncryption: false,
    updateMetadata: false,
  });

  // Drop bulky XMP metadata stream if present (preserves visible document & text)
  pdfDoc.catalog.delete(PDFName.of('Metadata'));

  // Stage 0: fast object-stream resave
  const stage0Bytes = await pdfDoc.save({ useObjectStreams: true, addDefaultPage: false });
  if (ceiling !== undefined && stage0Bytes.length <= ceiling) {
    return {
      bytes: stage0Bytes,
      imagesRecompressed: 0,
      strategy: 'pdf-object-streams',
    };
  }

  // Gather eligible DCT (JPEG) & Flate (unmasked RGB/Gray) image XObjects
  const candidates: EmbeddedImageCandidate[] = [];
  for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const raw = obj.contents;
    if (raw.length < 4096) continue; // Ignore tiny icons/artifacts

    if (isSimpleDctImage(obj.dict)) {
      const wObj = obj.dict.lookup(PDFName.of('Width'));
      const hObj = obj.dict.lookup(PDFName.of('Height'));
      candidates.push({
        ref,
        kind: 'dct',
        originalBytes: new Uint8Array(raw),
        originalWidth: wObj instanceof PDFNumber ? wObj.asNumber() : 0,
        originalHeight: hObj instanceof PDFNumber ? hObj.asNumber() : 0,
      });
    } else {
      const flateInfo = isSimpleFlateImage(obj.dict);
      if (flateInfo) {
        candidates.push({
          ref,
          kind: 'flate',
          originalBytes: new Uint8Array(raw),
          originalWidth: flateInfo.width,
          originalHeight: flateInfo.height,
          channels: flateInfo.channels,
        });
      }
    }
  }

  if (candidates.length === 0) {
    return {
      bytes: stage0Bytes.length < inputBytes.length ? stage0Bytes : inputBytes,
      imagesRecompressed: 0,
      strategy: 'pdf-object-streams',
    };
  }

  // Stage 1A: Image quality FIRST at original resolution (keeps text & vectors 100% crisp and selectable)
  // Stage 1B: Gentle embedded-image downscaling with readable quality floor (still keeps text untouched)
  // Binary-search quality at each maxDim step so we land at the HIGHEST quality that fits under ceiling!
  const bestByRef = new Map<PDFRef, { bytes: Uint8Array; width: number; height: number }>();
  let bestDocBytes = stage0Bytes;
  let lastReplacedCount = 0;

  const applyStep = async (maxDim: number, quality: number) => {
    const stepBest = new Map(bestByRef);
    const updates: Array<{ ref: PDFRef; encoded: { bytes: Uint8Array; width: number; height: number } }> = [];
    for (const c of candidates) {
      const encoded = await recompressCandidate(c, maxDim, quality);
      if (!encoded) continue;
      // Only replace if strictly smaller than the original embedded image stream
      if (encoded.bytes.length < c.originalBytes.length * 0.96) {
        stepBest.set(c.ref, encoded);
        updates.push({ ref: c.ref, encoded });
      }
    }
    if (updates.length === 0) {
      return { saved: stage0Bytes, replaced: 0, stepBest };
    }

    // Clone into a fresh load when comparing qualities so we never mutate/compound compression
    const workDoc = await PDFDocument.load(inputBytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    workDoc.catalog.delete(PDFName.of('Metadata'));
    let replaced = 0;
    for (const { ref, encoded } of updates) {
      const rawStream = workDoc.context.lookup(ref);
      if (rawStream instanceof PDFRawStream) {
        const newDict = rawStream.dict.clone(workDoc.context);
        newDict.set(PDFName.of('Width'), PDFNumber.of(encoded.width));
        newDict.set(PDFName.of('Height'), PDFNumber.of(encoded.height));
        newDict.set(PDFName.of('Length'), PDFNumber.of(encoded.bytes.length));
        newDict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        newDict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        workDoc.context.assign(ref, PDFRawStream.of(newDict, encoded.bytes));
        replaced++;
      }
    }
    const saved = await workDoc.save({ useObjectStreams: true, addDefaultPage: false });
    return { saved, replaced, stepBest };
  };

  // Scale stages: Infinity = original resolution (quality-only first!), then moderate downscales
  const stages: Array<{ maxDim: number; minQ: number; maxQ: number; label: string }> = [
    { maxDim: Infinity, minQ: 0.48, maxQ: 0.88, label: 'Optimizing embedded image quality' },
    { maxDim: 2200, minQ: 0.48, maxQ: 0.82, label: 'Optimizing images (2200 px)' },
    { maxDim: 1800, minQ: 0.46, maxQ: 0.78, label: 'Optimizing images (1800 px)' },
    { maxDim: 1450, minQ: 0.44, maxQ: 0.74, label: 'Optimizing images (1450 px)' },
    { maxDim: 1180, minQ: 0.42, maxQ: 0.70, label: 'Optimizing images (1180 px)' },
    { maxDim: 960, minQ: 0.38, maxQ: 0.64, label: 'Optimizing images (960 px)' },
  ];

  // If no ceiling (manual optimize), just apply one gentle high-quality pass at original resolution
  if (ceiling === undefined) {
    onProgress?.('Optimizing embedded image quality (text preserved)…', 45);
    const res = await applyStep(2200, 0.78);
    if (res.replaced > 0 && res.saved.length < bestDocBytes.length) {
      return {
        bytes: res.saved,
        imagesRecompressed: res.replaced,
        strategy: `pdf-tier1-images(${res.replaced}, q78)`,
      };
    }
    return {
      bytes: bestDocBytes,
      imagesRecompressed: 0,
      strategy: 'pdf-object-streams',
    };
  }

  for (let sIdx = 0; sIdx < stages.length; sIdx++) {
    const st = stages[sIdx];
    const basePct = 20 + Math.round((sIdx / stages.length) * 40);
    onProgress?.(`${st.label} (text preserved)…`, basePct);

    // Check lowest readable quality for this stage first; if it can't fit, move to next smaller stage
    const lowRes = await applyStep(st.maxDim, st.minQ);
    if (lowRes.saved.length < bestDocBytes.length) {
      bestDocBytes = lowRes.saved;
      lastReplacedCount = lowRes.replaced;
      bestByRef.clear();
      for (const [k, v] of lowRes.stepBest) bestByRef.set(k, v);
    }

    if (lowRes.saved.length > ceiling) {
      continue;
    }

    // It fits at minQ! Check maxQ quickly first, otherwise binary search UP for maximum clarity.
    const highRes = await applyStep(st.maxDim, st.maxQ);
    if (highRes.saved.length <= ceiling) {
      return {
        bytes: highRes.saved,
        imagesRecompressed: highRes.replaced,
        strategy: `pdf-tier1-images(${highRes.replaced}, q${Math.round(st.maxQ * 100)}${Number.isFinite(st.maxDim) ? `, ${st.maxDim}px` : ''})`,
      };
    }

    let lo = st.minQ;
    let hi = st.maxQ;
    let bestQ = st.minQ;
    let bestStageBytes = lowRes.saved;
    let bestStageCount = lowRes.replaced;

    for (let iter = 0; iter < 5; iter++) {
      const mid = (lo + hi) / 2;
      if (hi - lo < 0.04) break;
      const midRes = await applyStep(st.maxDim, mid);
      if (midRes.saved.length <= ceiling) {
        lo = mid;
        bestQ = mid;
        bestStageBytes = midRes.saved;
        bestStageCount = midRes.replaced;
      } else {
        hi = mid;
      }
    }

    return {
      bytes: bestStageBytes,
      imagesRecompressed: bestStageCount,
      strategy: `pdf-tier1-images(${bestStageCount}, q${Math.round(bestQ * 100)}${Number.isFinite(st.maxDim) ? `, ${st.maxDim}px` : ''})`,
    };
  }

  return {
    bytes: bestDocBytes,
    imagesRecompressed: lastReplacedCount,
    strategy:
      lastReplacedCount > 0 ? `pdf-tier1-images(${lastReplacedCount})` : 'pdf-object-streams',
  };
}

let pdfjsReady = false;
async function loadPdfJs(workerSrc?: string) {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjsReady) {
    if (workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
    } else if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('assets/pdf.worker.mjs');
    }
    pdfjsReady = true;
  }
  return pdfjs;
}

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

async function renderPdfAt(
  pdf: { numPages: number; getPage: (n: number) => Promise<any> },
  scale: number,
  quality: number,
  ceiling: number | undefined,
  onPageProgress?: (pageIdx: number, total: number) => void,
): Promise<{ bytes: Uint8Array | null; abortedEarly: boolean }> {
  const outDoc = await PDFDocument.create();
  let runningImageBytes = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    onPageProgress?.(p, pdf.numPages);
    const page = await pdf.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });

    // Use a real DOM <canvas> when available so pdf.js v4 never stalls on OffscreenCanvas quirks
    const canvas = createCanvas(vp.width, vp.height, true);
    const ctx = get2dContext(canvas);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await withTimeout(
      page.render({ canvasContext: ctx as any, viewport: vp }).promise,
      12_000,
      `PDF page ${p} render`,
    );
    const jpeg = await canvasToJpeg(canvas, quality);
    page.cleanup();

    runningImageBytes += jpeg.length;
    if (ceiling !== undefined && runningImageBytes > ceiling * 1.15) {
      return { bytes: null, abortedEarly: true };
    }

    const embedded = await outDoc.embedJpg(jpeg);
    const outPage = outDoc.addPage([baseVp.width, baseVp.height]);
    outPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: baseVp.width,
      height: baseVp.height,
    });
  }

  const saved = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
  return { bytes: saved, abortedEarly: false };
}

async function tier2RasterizePdf(
  inputBytes: Uint8Array,
  ceiling: number | undefined,
  workerSrc?: string,
  onProgress?: (stage: string, percent: number) => void,
): Promise<{ bytes: Uint8Array; strategy: string; pages: number }> {
  const pdfjs = await loadPdfJs(workerSrc);
  const task = pdfjs.getDocument({
    data: new Uint8Array(inputBytes),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: false,
    isOffscreenCanvasSupported: false,
    verbosity: 0,
  });

  const pdf = await task.promise;
  try {
    const pages = pdf.numPages;
    if (pages > 100) {
      throw new Error(`PDF has ${pages} pages (rasterize limit is 100 pages).`);
    }

    // Readability-first rasterization: try high DPI first, and at the highest DPI that fits
    // at minimum readable quality, binary search quality upward so text stays as crisp as possible.
    const scales = [
      { scale: 2.0, minQ: 0.48, maxQ: 0.85 }, // 144 DPI
      { scale: 1.75, minQ: 0.48, maxQ: 0.84 }, // 126 DPI
      { scale: 1.5, minQ: 0.46, maxQ: 0.82 }, // 108 DPI
      { scale: 1.3, minQ: 0.45, maxQ: 0.80 }, // 94 DPI
      { scale: 1.15, minQ: 0.44, maxQ: 0.78 }, // 83 DPI
      { scale: 1.0, minQ: 0.42, maxQ: 0.76 }, // 72 DPI
      { scale: 0.85, minQ: 0.40, maxQ: 0.72 }, // 61 DPI
    ];

    if (ceiling === undefined) {
      const { bytes } = await renderPdfAt(pdf, 1.5, 0.8, undefined, (p, total) => {
        onProgress?.(`Rendering PDF page ${p}/${total} (108 dpi)...`, 65 + Math.round((p / total) * 30));
      });
      if (!bytes) throw new Error('Rasterization produced no output.');
      return { bytes, pages, strategy: 'pdf-tier2-raster(108dpi, q80)' };
    }

    let bestBytes: Uint8Array | null = null;
    let bestScale = 0.85;
    let bestQ = 0.4;

    for (let i = 0; i < scales.length; i++) {
      const s = scales[i];
      const dpi = Math.round(s.scale * 72);
      const basePct = 62 + Math.round((i / scales.length) * 30);

      // Fast probe at minimum readable quality for this DPI
      const lowAttempt = await renderPdfAt(pdf, s.scale, s.minQ, ceiling, (p, total) => {
        onProgress?.(
          `Compressing full PDF page ${p}/${total} (${dpi} dpi)...`,
          Math.min(95, basePct + Math.round((p / total) * 3)),
        );
      });

      if (lowAttempt.bytes && (!bestBytes || lowAttempt.bytes.length < bestBytes.length)) {
        bestBytes = lowAttempt.bytes;
        bestScale = s.scale;
        bestQ = s.minQ;
      }

      if (!lowAttempt.bytes || lowAttempt.bytes.length > ceiling) {
        continue;
      }

      // Fits at readable minQ! Check maxQ first, otherwise binary search upward for sharpest text.
      const highAttempt = await renderPdfAt(pdf, s.scale, s.maxQ, ceiling);
      if (highAttempt.bytes && highAttempt.bytes.length <= ceiling) {
        return {
          bytes: highAttempt.bytes,
          pages,
          strategy: `pdf-tier2-raster(${dpi}dpi, q${Math.round(s.maxQ * 100)})`,
        };
      }

      let lo = s.minQ;
      let hi = s.maxQ;
      let chosenBytes = lowAttempt.bytes;
      let chosenQ = s.minQ;

      for (let iter = 0; iter < 5; iter++) {
        if (hi - lo < 0.04) break;
        const mid = (lo + hi) / 2;
        const midAttempt = await renderPdfAt(pdf, s.scale, mid, ceiling);
        if (midAttempt.bytes && midAttempt.bytes.length <= ceiling) {
          lo = mid;
          chosenQ = mid;
          chosenBytes = midAttempt.bytes;
        } else {
          hi = mid;
        }
      }

      return {
        bytes: chosenBytes,
        pages,
        strategy: `pdf-tier2-raster(${dpi}dpi, q${Math.round(chosenQ * 100)})`,
      };
    }

    // Last-resort readable floor (never drop below ~52 DPI / q36 so text remains legible)
    if (!bestBytes) {
      const floorScale = 0.72;
      const floorQ = 0.36;
      const { bytes } = await renderPdfAt(pdf, floorScale, floorQ, undefined, (p, total) => {
        onProgress?.(`Compressing full PDF page ${p}/${total} (52 dpi)...`, 92);
      });
      if (!bytes) throw new Error('Rasterization produced no output.');
      bestBytes = bytes;
      bestScale = floorScale;
      bestQ = floorQ;
    }

    return {
      bytes: bestBytes,
      pages,
      strategy: `pdf-tier2-raster(${Math.round(bestScale * 72)}dpi, q${Math.round(bestQ * 100)})`,
    };
  } finally {
    await pdf.destroy();
  }
}

export async function compressPdf(
  inputBytes: Uint8Array,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  workerSrc?: string,
  onProgress?: (stage: string, percent: number) => void,
): Promise<CompressionResult> {
  const maxBytes = options.maxBytes;
  const minBytes = options.minBytes;
  const ceiling = maxBytes ? safeTargetBytes(maxBytes) : undefined;
  const allowRasterize = options.allowRasterize !== false;
  const outName = replaceFileExtension(meta.name, 'application/pdf');

  // If the PDF is below the required minimum size, pad safely using an XMP Metadata stream
  if (minBytes !== undefined && inputBytes.length < minBytes) {
    onProgress?.('Increasing PDF size to meet minimum requirement...', 40);
    try {
      const targetBoost = computeBoostTargetBytes(minBytes, maxBytes);
      const boosted = await padPdfWithXmpMetadata(inputBytes, targetBoost);
      const metMin = boosted.length >= minBytes;
      const metMax = maxBytes === undefined || boosted.length <= maxBytes;
      onProgress?.('Done', 100);
      return {
        name: outName,
        mime: 'application/pdf',
        originalSize: inputBytes.length,
        compressedSize: boosted.length,
        strategy: 'pdf-xmp-pad',
        rasterized: false,
        metLimit: metMin && metMax,
        skipped: boosted.length === inputBytes.length,
        warning: metMin
          ? 'Adjusted locally using spec-valid XMP metadata to meet the minimum size.'
          : 'Could not increase PDF size to the required minimum.',
        bytes: boosted,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/encrypt/i.test(msg)) {
        return {
          name: meta.name,
          mime: 'application/pdf',
          originalSize: inputBytes.length,
          compressedSize: inputBytes.length,
          strategy: 'skipped-encrypted',
          rasterized: false,
          metLimit: false,
          skipped: true,
          warning: 'PDF is password-protected or encrypted; cannot adjust size locally without unlocking it.',
          bytes: inputBytes,
        };
      }
      return {
        name: meta.name,
        mime: 'application/pdf',
        originalSize: inputBytes.length,
        compressedSize: inputBytes.length,
        strategy: 'pad-failed',
        rasterized: false,
        metLimit: false,
        skipped: true,
        warning: `Could not increase PDF size (${msg}).`,
        bytes: inputBytes,
      };
    }
  }

  let tier1Bytes: Uint8Array = inputBytes;
  let tier1Strategy = 'kept-original';
  let encryptedError = false;

  try {
    const t1 = await tier1OptimizePdf(inputBytes, ceiling, onProgress);
    if (t1.bytes.length < tier1Bytes.length) {
      tier1Bytes = t1.bytes;
      tier1Strategy = t1.strategy;
    }
    if (ceiling === undefined || tier1Bytes.length <= ceiling) {
      onProgress?.('Done', 100);
      return {
        name: outName,
        mime: 'application/pdf',
        originalSize: inputBytes.length,
        compressedSize: tier1Bytes.length,
        strategy: tier1Strategy,
        rasterized: false,
        metLimit: maxBytes === undefined || tier1Bytes.length <= maxBytes,
        skipped: tier1Bytes === inputBytes,
        bytes: tier1Bytes,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt/i.test(msg)) {
      encryptedError = true;
    }
  }

  if (encryptedError) {
    return {
      name: meta.name,
      mime: 'application/pdf',
      originalSize: inputBytes.length,
      compressedSize: inputBytes.length,
      strategy: 'skipped-encrypted',
      rasterized: false,
      metLimit: false,
      skipped: true,
      warning: 'PDF is password-protected or encrypted; cannot compress locally without unlocking it.',
      bytes: inputBytes,
    };
  }

  // Tier 2: Rasterize fallback if Tier 1 couldn't hit target
  if (allowRasterize) {
    try {
      const t2 = await tier2RasterizePdf(inputBytes, ceiling, workerSrc, onProgress);
      if (t2.bytes.length < tier1Bytes.length) {
        onProgress?.('Done', 100);
        const met = maxBytes === undefined || t2.bytes.length <= maxBytes;
        return {
          name: outName,
          mime: 'application/pdf',
          originalSize: inputBytes.length,
          compressedSize: t2.bytes.length,
          strategy: t2.strategy,
          rasterized: true,
          metLimit: met,
          warning: met
            ? 'Pages were rasterized to meet the size limit (text is no longer selectable).'
            : 'Reached minimum readable quality floor; file is still above the required limit.',
          bytes: t2.bytes,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        name: outName,
        mime: 'application/pdf',
        originalSize: inputBytes.length,
        compressedSize: tier1Bytes.length,
        strategy: tier1Strategy,
        rasterized: false,
        metLimit: maxBytes === undefined || tier1Bytes.length <= maxBytes,
        skipped: tier1Bytes === inputBytes,
        warning: `Could not rasterize PDF (${msg}). Used best lossless result.`,
        bytes: tier1Bytes,
      };
    }
  }

  onProgress?.('Done', 100);
  const met = maxBytes === undefined || tier1Bytes.length <= maxBytes;
  return {
    name: outName,
    mime: 'application/pdf',
    originalSize: inputBytes.length,
    compressedSize: tier1Bytes.length,
    strategy: tier1Strategy,
    rasterized: false,
    metLimit: met,
    skipped: tier1Bytes === inputBytes,
    warning: !met
      ? allowRasterize
        ? 'Could not shrink PDF further without losing readability.'
        : 'Kept text selectable; enable PDF rasterization to shrink further.'
      : undefined,
    bytes: tier1Bytes,
  };
}
