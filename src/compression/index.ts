import type { CompressionJobMeta, CompressionOptions, CompressionResult } from '../shared/types';
import { isImageMime, isPdfMime } from '../shared/evaluator';
import { compressImage } from './imageCompressor';
import { compressPdf } from './pdfCompressor';
import { convertImageToPdf } from './imageToPdf';
import { convertPdfToImage } from './pdfToImage';

export async function compressFileBytes(
  inputBytes: Uint8Array,
  meta: CompressionJobMeta,
  options: CompressionOptions,
  config?: {
    pdfWorkerSrc?: string;
    onProgress?: (stage: string, percent: number) => void;
  },
): Promise<CompressionResult> {
  if (isPdfMime(meta.mime)) {
    if (
      options.targetMime === 'image/jpeg' ||
      options.targetMime === 'image/png' ||
      options.targetMime === 'image/webp'
    ) {
      return convertPdfToImage(inputBytes, meta, options, config?.pdfWorkerSrc, config?.onProgress);
    }
    return compressPdf(inputBytes, meta, options, config?.pdfWorkerSrc, config?.onProgress);
  }
  if (isImageMime(meta.mime)) {
    if (options.targetMime === 'application/pdf') {
      return convertImageToPdf(inputBytes, meta, options, config?.onProgress);
    }
    return compressImage(inputBytes, meta, options, config?.onProgress);
  }
  return {
    name: meta.name,
    mime: meta.mime,
    originalSize: inputBytes.length,
    compressedSize: inputBytes.length,
    strategy: 'unsupported',
    metLimit: false,
    skipped: true,
    warning: `Unsupported format: ${meta.mime}. Supported: PDF, JPG, PNG, WebP.`,
    bytes: inputBytes,
  };
}
