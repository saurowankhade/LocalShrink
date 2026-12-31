import type { CompressionJobMeta, CompressionOptions, CompressionResult } from '../shared/types';
import { safeTargetBytes } from '../shared/evaluator';
import { replaceFileExtension } from '../shared/format';
import { computeBoostTargetBytes, padImageBytes } from './sizeBooster';

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function createCanvas(width: number, height: number): AnyCanvas {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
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

async function canvasToUint8(
  canvas: AnyCanvas,
  mime: string,
  quality?: number,
): Promise<Uint8Array> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    const blob = await canvas.convertToBlob({ type: mime, quality });
    return new Uint8Array(await blob.arrayBuffer());
  }
  const htmlCanvas = canvas as HTMLCanvasElement;
  const blob = await new Promise<Blob>((resolve, reject) => {
    htmlCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error(`Canvas encoding failed for ${mime}`))),
      mime,
      quality,
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function drawResized(
  bitmap: ImageBitmap,
  targetW: number,
  targetH: number,
  fillWhite: boolean,
  exact: boolean,
): AnyCanvas {
  const canvas = createCanvas(targetW, targetH);
  const ctx = get2dContext(canvas);
  if (fillWhite) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) {
    ctx.imageSmoothingQuality = 'high';
  }

  if (exact) {
    const srcRatio = bitmap.width / bitmap.height;
    const dstRatio = canvas.width / canvas.height;
    const ratioDiff = Math.abs(srcRatio - dstRatio) / dstRatio;

    if (ratioDiff <= 0.15) {
      // Gentle center cover-crop when aspect ratio is already close
      let sx = 0;
      let sy = 0;
      let sw = bitmap.width;
      let sh = bitmap.height;
      if (srcRatio > dstRatio) {
        sw = Math.round(bitmap.height * dstRatio);
        sx = Math.round((bitmap.width - sw) / 2);
      } else {
        sh = Math.round(bitmap.width / dstRatio);
        sy = Math.round((bitmap.height - sh) / 2);
      }
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    } else {
      // Preserve full image (never clip signatures/text) centered on white/transparent canvas
      const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
      const dw = Math.round(bitmap.width * scale);
      const dh = Math.round(bitmap.height * scale);
      const dx = Math.round((canvas.width - dw) / 2);
      const dy = Math.round((canvas.height - dh) / 2);
      ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, dx, dy, dw, dh);
    }
  } else {
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

function fitDimensions(
  srcW: number,
  srcH: number,
  maxW?: number,
  maxH?: number,
  scale = 1,
): { width: number; height: number } {
  let w = srcW * scale;
  let h = srcH * scale;
  if (maxW && maxH && (w > maxW || h > maxH)) {
    const s = Math.min(maxW / w, maxH / h);
    w *= s;
    h *= s;
  }
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
}

async function binarySearchQuality(
  canvas: AnyCanvas,
  mime: 'image/jpeg' | 'image/webp',
  ceiling: number,
  minQ: number,
  maxQ: number,
  iterations = 7,
): Promise<{ bytes: Uint8Array; quality: number; met: boolean }> {
  // Fast check at maxQ first
  const highBytes = await canvasToUint8(canvas, mime, maxQ);
  if (highBytes.length <= ceiling) {
    return { bytes: highBytes, quality: maxQ, met: true };
  }

  // Fast check at minQ
  const lowBytes = await canvasToUint8(canvas, mime, minQ);
  if (lowBytes.length > ceiling) {
    return { bytes: lowBytes, quality: minQ, met: false };
  }

  let lo = minQ;
  let hi = maxQ;
  let best = lowBytes;
  let bestQ = minQ;

  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    const candidate = await canvasToUint8(canvas, mime, mid);
    if (candidate.length <= ceiling) {
      best = candidate;
      bestQ = mid;
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo < 0.02) break;
  }

  return { bytes: best, quality: bestQ, met: true };
}

export async function compressImage(
  inputBytes: Uint8Array,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  onProgress?: (stage: string, percent: number) => void,
): Promise<CompressionResult> {
  onProgress?.('Decoding image…', 15);
  const srcBlob = new Blob([inputBytes as BlobPart], { type: meta.mime });
  const bitmap = await createImageBitmap(srcBlob);

  try {
    const origW = bitmap.width;
    const origH = bitmap.height;
    const formatForced = Boolean(options.targetMime && options.targetMime !== meta.mime);
    const exactDims = Boolean(options.exactDimensions && options.targetWidth && options.targetHeight);
    const resizeNeeded =
      exactDims
        ? origW !== options.targetWidth || origH !== options.targetHeight
        : Boolean(
            options.targetWidth &&
              options.targetHeight &&
              (origW > options.targetWidth || origH > options.targetHeight),
          );

    let outMime: 'image/jpeg' | 'image/png' | 'image/webp' =
      options.targetMime === 'image/jpeg' ||
      options.targetMime === 'image/png' ||
      options.targetMime === 'image/webp'
        ? options.targetMime
        : meta.mime === 'image/png'
          ? 'image/png'
          : meta.mime === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';

    const maxBytes = options.maxBytes;
    const minBytes = options.minBytes;
    const ceiling = maxBytes ? safeTargetBytes(maxBytes) : undefined;
    const maxQ = options.manualQuality ?? 0.9;

    let bestBytes: Uint8Array | undefined;
    let bestW = origW;
    let bestH = origH;
    let bestMime = outMime;
    let bestQuality = maxQ;
    let metLimit = true;

    const encodeAt = async (
      scale: number,
      mime: 'image/jpeg' | 'image/png' | 'image/webp',
      minQ: number,
      topQ: number,
    ) => {
      const dims = exactDims
        ? { width: options.targetWidth!, height: options.targetHeight! }
        : fitDimensions(origW, origH, options.targetWidth, options.targetHeight, scale);
      const canvas = drawResized(bitmap, dims.width, dims.height, mime === 'image/jpeg', exactDims);

      if (mime === 'image/png') {
        const bytes = await canvasToUint8(canvas, 'image/png');
        return {
          bytes,
          w: dims.width,
          h: dims.height,
          quality: 1,
          met: ceiling === undefined || bytes.length <= ceiling,
        };
      }

      if (ceiling === undefined) {
        const bytes = await canvasToUint8(canvas, mime, topQ);
        return { bytes, w: dims.width, h: dims.height, quality: topQ, met: true };
      }

      const res = await binarySearchQuality(canvas, mime, ceiling, minQ, topQ);
      return { bytes: res.bytes, w: dims.width, h: dims.height, quality: res.quality, met: res.met };
    };

    // Case 1: Exact dimensions required
    if (exactDims) {
      onProgress?.(`Resizing to ${options.targetWidth}×${options.targetHeight} px…`, 45);
      let attempt = await encodeAt(1, outMime, 0.15, maxQ);
      if (!attempt.met && outMime === 'image/png' && !formatForced) {
        // Switching PNG -> JPEG is dramatically smaller when format isn't locked to PNG
        onProgress?.('Converting PNG to JPEG to meet size limit…', 65);
        outMime = 'image/jpeg';
        attempt = await encodeAt(1, 'image/jpeg', 0.15, maxQ);
      }
      bestBytes = attempt.bytes;
      bestW = attempt.w;
      bestH = attempt.h;
      bestMime = outMime;
      bestQuality = attempt.quality;
      metLimit = maxBytes === undefined ? true : bestBytes.length <= maxBytes;
    } else if (ceiling === undefined) {
      // Case 2: Format conversion, max-dimension resize, or manual compress without strict maxBytes
      onProgress?.('Encoding image…', 55);
      const attempt = await encodeAt(1, outMime, 0.5, maxQ);
      bestBytes = attempt.bytes;
      bestW = attempt.w;
      bestH = attempt.h;
      bestMime = outMime;
      bestQuality = attempt.quality;
      metLimit = true;
    } else {
      // Case 3: Flexible dimensions with strict maxBytes ceiling
      const scales = [1.0, 0.85, 0.72, 0.6, 0.48, 0.38, 0.28, 0.2];
      // For PNG (no quality knob) when format isn't strictly locked, try JPEG after full-res PNG fails
      if (outMime === 'image/png') {
        const pngAttempt = await encodeAt(1.0, 'image/png', 1, 1);
        bestBytes = pngAttempt.bytes;
        bestW = pngAttempt.w;
        bestH = pngAttempt.h;
        bestMime = 'image/png';
        metLimit = pngAttempt.bytes.length <= maxBytes!;

        if (!pngAttempt.met && !formatForced) {
          onProgress?.('Switching PNG to JPEG to hit size target…', 40);
          outMime = 'image/jpeg';
        }
      }

      if (outMime === 'image/png') {
        // Strictly required to stay PNG — shrink dimensions until it fits
        for (let i = 1; i < scales.length && !metLimit; i++) {
          onProgress?.(`Scaling PNG (${Math.round(scales[i] * 100)}%)…`, 35 + i * 7);
          const attempt = await encodeAt(scales[i], 'image/png', 1, 1);
          bestBytes = attempt.bytes;
          bestW = attempt.w;
          bestH = attempt.h;
          bestMime = 'image/png';
          metLimit = attempt.bytes.length <= maxBytes!;
          if (attempt.met) break;
        }
      } else {
        // Lossy JPEG / WebP: keep high resolution if decent quality fits; downscale before getting blocky
        for (let i = 0; i < scales.length; i++) {
          const scale = scales[i];
          const minQ = i < 2 ? 0.5 : i < 4 ? 0.42 : 0.28;
          onProgress?.(`Compressing (${Math.round(scale * 100)}% scale)…`, 25 + i * 8);
          const attempt = await encodeAt(scale, outMime, minQ, maxQ);
          if (!bestBytes || attempt.bytes.length < bestBytes.length || attempt.met) {
            bestBytes = attempt.bytes;
            bestW = attempt.w;
            bestH = attempt.h;
            bestMime = outMime;
            bestQuality = attempt.quality;
          }
          if (attempt.met) {
            metLimit = true;
            break;
          }
        }

        // Last-resort lowest quality at smallest scale
        if (bestBytes && bestBytes.length > maxBytes!) {
          onProgress?.('Applying maximum compression…', 90);
          const fallback = await encodeAt(0.15, outMime, 0.12, 0.25);
          if (fallback.bytes.length < bestBytes.length) {
            bestBytes = fallback.bytes;
            bestW = fallback.w;
            bestH = fallback.h;
            bestMime = outMime;
            bestQuality = fallback.quality;
          }
          metLimit = bestBytes.length <= maxBytes!;
        } else {
          metLimit = true;
        }
      }
    }

    if (!bestBytes) {
      throw new Error('Failed to encode compressed image.');
    }

    // If result ended up below minBytes: first try boosting real encoding quality (staying under maxBytes),
    // then apply spec-valid metadata padding (JPEG COM / PNG tEXt / WebP JUNK) so the file lands cleanly inside [minBytes, maxBytes].
    let padded = false;
    if (minBytes !== undefined && bestBytes.length < minBytes) {
      const targetBoost = computeBoostTargetBytes(minBytes, maxBytes);
      if (bestMime === 'image/jpeg' || bestMime === 'image/webp') {
        onProgress?.('Boosting image quality to meet minimum size…', 82);
        const dims = exactDims
          ? { width: options.targetWidth!, height: options.targetHeight! }
          : { width: bestW, height: bestH };
        const canvas = drawResized(bitmap, dims.width, dims.height, bestMime === 'image/jpeg', exactDims);
        const maxAllow = maxBytes !== undefined ? safeTargetBytes(maxBytes) : undefined;
        const boosted = await canvasToUint8(canvas, bestMime, 1.0);
        if (maxAllow === undefined || boosted.length <= maxAllow) {
          if (boosted.length > bestBytes.length) {
            bestBytes = boosted;
            bestQuality = 1.0;
          }
        } else {
          const res = await binarySearchQuality(canvas, bestMime, maxAllow, bestQuality, 1.0, 6);
          if (res.bytes.length > bestBytes.length) {
            bestBytes = res.bytes;
            bestQuality = res.quality;
          }
        }
      }

      if (bestBytes.length < minBytes) {
        onProgress?.('Padding file metadata to meet minimum size…', 92);
        const nextPadded = padImageBytes(bestBytes, bestMime, targetBoost);
        if (nextPadded.length > bestBytes.length) {
          bestBytes = nextPadded;
          padded = true;
        }
      }
    }

    // Guard against making an already-compliant image bigger when neither format nor size required it
    if (
      !formatForced &&
      !resizeNeeded &&
      !padded &&
      (minBytes === undefined || inputBytes.length >= minBytes) &&
      bestBytes.length >= inputBytes.length &&
      (maxBytes === undefined || inputBytes.length <= maxBytes)
    ) {
      onProgress?.('Original is already smaller - keeping original.', 100);
      return {
        name: meta.name,
        mime: meta.mime,
        originalSize: inputBytes.length,
        compressedSize: inputBytes.length,
        width: origW,
        height: origH,
        strategy: 'kept-original',
        metLimit: maxBytes === undefined || inputBytes.length <= maxBytes,
        skipped: true,
        bytes: inputBytes,
      };
    }

    const outName = bestMime !== meta.mime ? replaceFileExtension(meta.name, bestMime) : meta.name;
    const parts: string[] = [];
    if (bestMime !== meta.mime) parts.push(`→${bestMime.replace('image/', '').toUpperCase()}`);
    if (bestW !== origW || bestH !== origH) parts.push(`${bestW}×${bestH}px`);
    if (bestMime !== 'image/png') parts.push(`q${Math.round(bestQuality * 100)}`);
    if (padded) parts.push('padded');
    const strategy = `canvas(${parts.join(', ') || 'lossless'})`;
    const meetsMin = minBytes === undefined || bestBytes.length >= minBytes;
    const meetsMax = maxBytes === undefined || bestBytes.length <= maxBytes;
    metLimit = meetsMin && meetsMax;

    onProgress?.('Done', 100);
    return {
      name: outName,
      mime: bestMime,
      originalSize: inputBytes.length,
      compressedSize: bestBytes.length,
      width: bestW,
      height: bestH,
      strategy,
      metLimit,
      warning: !meetsMax && maxBytes !== undefined
        ? 'Reached minimum practical quality; still above target limit.'
        : !meetsMin && minBytes !== undefined
          ? 'Could not raise file size to the required minimum.'
          : padded
            ? 'Adjusted locally using spec-valid metadata padding to meet the minimum size.'
            : undefined,
      bytes: bestBytes,
    };
  } finally {
    bitmap.close();
  }
}
