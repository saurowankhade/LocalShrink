import type { FileConstraint } from './types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1).replace(/\.0$/, '')} KB`;
  }
  const mb = kb / 1024;
  return mb >= 10 ? `${mb.toFixed(1).replace(/\.0$/, '')} MB` : `${mb.toFixed(2).replace(/\.?0+$/, '')} MB`;
}

export function formatSavings(original: number, compressed: number): string {
  if (original <= 0) return '0%';
  const pct = Math.round(((original - compressed) / original) * 100);
  if (pct > 0) return `-${pct}%`;
  if (pct < 0) return `+${Math.abs(pct)}%`;
  return '0%';
}

export function describeConstraint(c: FileConstraint): string {
  const parts: string[] = [];
  if (c.minBytes !== undefined && c.maxBytes !== undefined) {
    parts.push(`${formatBytes(c.minBytes)} – ${formatBytes(c.maxBytes)}`);
  } else if (c.maxBytes !== undefined) {
    parts.push(`≤ ${formatBytes(c.maxBytes)}`);
  } else if (c.minBytes !== undefined) {
    parts.push(`≥ ${formatBytes(c.minBytes)}`);
  }

  if (c.exactWidth && c.exactHeight) {
    parts.push(`${c.exactWidth}×${c.exactHeight} px`);
  } else if (c.maxWidth && c.maxHeight) {
    parts.push(`≤ ${c.maxWidth}×${c.maxHeight} px`);
  }

  if (c.allowedExtensions && c.allowedExtensions.length > 0) {
    parts.push(c.allowedExtensions.slice(0, 3).join('/'));
  }

  return parts.length > 0 ? parts.join(' · ') : 'No limit detected';
}

export function replaceFileExtension(name: string, targetMime: string): string {
  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
  };
  const newExt = extMap[targetMime];
  if (!newExt) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base}.${newExt}`;
}
