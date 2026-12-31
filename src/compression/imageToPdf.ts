import { PDFDocument } from 'pdf-lib';
import type { CompressionJobMeta, CompressionOptions, CompressionResult } from '../shared/types';
import { safeTargetBytes } from '../shared/evaluator';
import { replaceFileExtension } from '../shared/format';
import { compressImage } from './imageCompressor';
import { computeBoostTargetBytes, padPdfWithXmpMetadata } from './sizeBooster';

/**
 * Converts a user-supplied image (JPG/PNG/WebP/BMP/GIF) into a single-page PDF,
 * sized cleanly onto an aspect-matched A4-scaled page and compressed under `maxBytes`
 * when a PDF-only field receives an image.
 */
export async function convertImageToPdf(
  inputBytes: Uint8Array,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  onProgress?: (stage: string, percent: number) => void,
): Promise<CompressionResult> {
  onProgress?.('Converting image to PDF…', 15);

  // Reserve a small overhead budget for PDF container wrapper (~3.5 KB)
  const pdfOverhead = 4096;
  const maxImgBytes =
    options.maxBytes !== undefined
      ? Math.max(4096, safeTargetBytes(options.maxBytes) - pdfOverhead)
      : undefined;

  const imgResult = await compressImage(
    inputBytes,
    meta,
    {
      maxBytes: maxImgBytes,
      targetMime: 'image/jpeg',
      targetWidth: 1654, // ~200 DPI A4 width ceiling
      targetHeight: 2339, // ~200 DPI A4 height ceiling
      exactDimensions: false,
      manualQuality: options.manualQuality ?? 0.85,
    },
    (stage, pct) => onProgress?.(stage, 15 + Math.round(pct * 0.6)),
  );

  onProgress?.('Wrapping image inside PDF…', 85);
  const doc = await PDFDocument.create();
  const embedded = await doc.embedJpg(imgResult.bytes);

  // Use A4 dimensions in PDF points (595.28 × 841.89) matching orientation,
  // centering image with modest 24pt margin so printed copies look neat.
  const isLandscape = embedded.width > embedded.height;
  const pageW = isLandscape ? 841.89 : 595.28;
  const pageH = isLandscape ? 595.28 : 841.89;
  const margin = 24;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;
  const scale = Math.min(availW / embedded.width, availH / embedded.height);
  const drawW = embedded.width * scale;
  const drawH = embedded.height * scale;

  const page = doc.addPage([pageW, pageH]);
  page.drawImage(embedded, {
    x: (pageW - drawW) / 2,
    y: (pageH - drawH) / 2,
    width: drawW,
    height: drawH,
  });

  let pdfBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  let padded = false;
  if (options.minBytes !== undefined && pdfBytes.length < options.minBytes) {
    const boostTarget = computeBoostTargetBytes(options.minBytes, options.maxBytes);
    const boosted = await padPdfWithXmpMetadata(pdfBytes, boostTarget);
    if (boosted.length > pdfBytes.length) {
      pdfBytes = boosted;
      padded = true;
    }
  }
  const outName = replaceFileExtension(meta.name, 'application/pdf');
  const metMin = options.minBytes === undefined || pdfBytes.length >= options.minBytes;
  const metMax = options.maxBytes === undefined || pdfBytes.length <= options.maxBytes;
  const metLimit = metMin && metMax;

  onProgress?.('Done', 100);
  return {
    name: outName,
    mime: 'application/pdf',
    originalSize: inputBytes.length,
    compressedSize: pdfBytes.length,
    width: imgResult.width,
    height: imgResult.height,
    strategy: `image→pdf(${imgResult.strategy}${padded ? ', xmp-pad' : ''})`,
    rasterized: false,
    metLimit,
    warning: !metMax && options.maxBytes !== undefined
      ? 'Converted image to PDF, but output is still above the required limit.'
      : padded
        ? 'Adjusted locally using spec-valid XMP metadata to meet the minimum size.'
        : undefined,
    bytes: pdfBytes,
  };
}
