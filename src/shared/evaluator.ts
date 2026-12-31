import type { EvaluationResult, FileConstraint, FileLike } from './types';
import { formatBytes } from './format';

const COMPRESSIBLE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/gif',
]);

export function normalizeMime(file: Pick<FileLike, 'name' | 'type'>): string {
  const raw = (file.type || '').toLowerCase().trim();
  if (raw === 'image/jpg' || raw === 'image/pjpeg') return 'image/jpeg';
  if (raw) return raw;

  const ext = file.name.toLowerCase().split('.').pop() || '';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
    case 'jpe':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    case 'pdf':
      return 'application/pdf';
    default:
      return 'application/octet-stream';
  }
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

export function isPdfMime(mime: string): boolean {
  return mime === 'application/pdf';
}

export function isMimeAllowed(mime: string, allowedTypes?: string[]): boolean {
  if (!allowedTypes || allowedTypes.length === 0) return true;
  const norm = mime.toLowerCase();
  for (const allowed of allowedTypes) {
    if (allowed === '*/*' || allowed === norm) return true;
    if (allowed.endsWith('/*')) {
      const prefix = allowed.slice(0, -1);
      if (norm.startsWith(prefix)) return true;
    }
  }
  return false;
}

function pickConversionMime(
  currentMime: string,
  allowedTypes?: string[],
): 'image/jpeg' | 'image/png' | 'image/webp' | undefined {
  if (!isImageMime(currentMime) && !isPdfMime(currentMime)) return undefined;
  if (!allowedTypes || allowedTypes.length === 0) return undefined;
  if (allowedTypes.includes('image/jpeg')) return 'image/jpeg';
  if (allowedTypes.includes('image/webp')) return 'image/webp';
  if (allowedTypes.includes('image/png')) return 'image/png';
  if (allowedTypes.includes('image/*')) return 'image/jpeg';
  return undefined;
}

export function hasActionableConstraint(c: FileConstraint): boolean {
  return (
    c.maxBytes !== undefined ||
    c.minBytes !== undefined ||
    c.exactWidth !== undefined ||
    c.exactHeight !== undefined ||
    c.maxWidth !== undefined ||
    c.maxHeight !== undefined ||
    (c.allowedTypes !== undefined && c.allowedTypes.length > 0)
  );
}

/**
 * Core zero-overhead pass-through gate.
 * Returns `action: 'pass'` whenever the file already satisfies all known constraints
 * or when no constraints exist — so the extension does zero compression work.
 */
export function evaluateFile(file: FileLike, constraint: FileConstraint): EvaluationResult {
  if (!hasActionableConstraint(constraint)) {
    return {
      action: 'pass',
      reasons: [],
      needsResize: false,
      message: 'No upload limit detected — passing through untouched.',
    };
  }

  const mime = normalizeMime(file);
  const reasons: string[] = [];
  let needsResize = false;
  let targetWidth: number | undefined;
  let targetHeight: number | undefined;
  let targetMime: EvaluationResult['targetMime'];

  // Check format mismatch
  const formatAllowed = isMimeAllowed(mime, constraint.allowedTypes);
  if (!formatAllowed) {
    if (isImageMime(mime)) {
      const converted = pickConversionMime(mime, constraint.allowedTypes);
      if (converted) {
        targetMime = converted;
        reasons.push(`format (${mime.replace('image/', '').toUpperCase()} → ${converted.replace('image/', '').toUpperCase()})`);
      } else if (constraint.allowedTypes?.includes('application/pdf')) {
        targetMime = 'application/pdf';
        reasons.push(`format (${mime.replace('image/', '').toUpperCase()} → PDF)`);
      } else {
        return {
          action: 'unsupported',
          reasons: [`Expected ${constraint.allowedExtensions?.join('/') || constraint.allowedTypes?.join(', ')}`],
          needsResize: false,
          message: `File type ${mime} isn't accepted here and can't be auto-converted.`,
        };
      }
    } else if (isPdfMime(mime)) {
      const converted = pickConversionMime(mime, constraint.allowedTypes);
      if (converted) {
        targetMime = converted;
        reasons.push(`format (PDF -> ${converted.replace('image/', '').toUpperCase()})`);
      } else {
        return {
          action: 'unsupported',
          reasons: [`Expected ${constraint.allowedExtensions?.join('/') || constraint.allowedTypes?.join(', ')}`],
          needsResize: false,
          message: `File type ${mime} isn't accepted here and can't be auto-converted.`,
        };
      }
    } else {
      return {
        action: 'unsupported',
        reasons: [`Expected ${constraint.allowedExtensions?.join('/') || constraint.allowedTypes?.join(', ')}`],
        needsResize: false,
        message: `File type ${mime} isn't accepted here and can't be auto-converted.`,
      };
    }
  }

  // Check pixel dimensions for images
  if (isImageMime(mime) && file.width && file.height) {
    if (constraint.exactWidth && constraint.exactHeight) {
      if (file.width !== constraint.exactWidth || file.height !== constraint.exactHeight) {
        needsResize = true;
        targetWidth = constraint.exactWidth;
        targetHeight = constraint.exactHeight;
        reasons.push(`dimensions (${file.width}×${file.height} → ${constraint.exactWidth}×${constraint.exactHeight} px)`);
      }
    } else if (constraint.maxWidth && constraint.maxHeight) {
      if (file.width > constraint.maxWidth || file.height > constraint.maxHeight) {
        needsResize = true;
        targetWidth = constraint.maxWidth;
        targetHeight = constraint.maxHeight;
        reasons.push(`dimensions (${file.width}×${file.height} > ${constraint.maxWidth}×${constraint.maxHeight} px)`);
      }
    }
  }

  // Check max size
  const overMax = constraint.maxBytes !== undefined && file.size > constraint.maxBytes;
  if (overMax && constraint.maxBytes !== undefined) {
    reasons.push(`size (${formatBytes(file.size)} > ${formatBytes(constraint.maxBytes)})`);
  }

  // Check min size: boost spec-valid size for PDF/JPG/PNG/WebP; warn only for unsupported types
  const underMin = constraint.minBytes !== undefined && file.size < constraint.minBytes;
  if (underMin && !overMax && !needsResize && formatAllowed && constraint.minBytes !== undefined) {
    if (isPdfMime(mime) || COMPRESSIBLE_IMAGE_MIMES.has(mime)) {
      return {
        action: 'boost',
        reasons: [`size (${formatBytes(file.size)} < ${formatBytes(constraint.minBytes)} min)`],
        needsResize: false,
        message: `Increasing file size locally to meet the ${formatBytes(constraint.minBytes)} minimum.`,
      };
    }
    return {
      action: 'warn-under-min',
      reasons: [`size (${formatBytes(file.size)} < ${formatBytes(constraint.minBytes)})`],
      needsResize: false,
      message: `File is ${formatBytes(file.size)}, below the required minimum of ${formatBytes(constraint.minBytes)}. Upload a higher-resolution copy.`,
    };
  }

  // Nothing failed — pure pass-through!
  if (!overMax && !needsResize && formatAllowed) {
    return {
      action: 'pass',
      reasons: [],
      needsResize: false,
      message: 'Already meets upload requirements — untouched.',
    };
  }

  // Verify we actually support compressing this file type
  if (!isPdfMime(mime) && !COMPRESSIBLE_IMAGE_MIMES.has(mime)) {
    return {
      action: 'unsupported',
      reasons,
      needsResize: false,
      message: `Cannot auto-compress ${file.name} (${mime}). Supported: PDF, JPG, PNG, WebP.`,
    };
  }

  return {
    action: 'compress',
    reasons,
    targetMime,
    needsResize,
    targetWidth,
    targetHeight,
    message: `Optimizing for ${reasons.join(', ')}`,
  };
}

/**
 * Computes a safe internal byte ceiling that satisfies both binary (1024)
 * and decimal (1000) server-side checks.
 * E.g. 200 KiB = 204,800 B; 204,800 * 0.96 = 196,608 B (< 200,000 B decimal!).
 */
export function safeTargetBytes(maxBytes: number): number {
  return Math.max(1024, Math.floor(maxBytes * 0.95));
}
