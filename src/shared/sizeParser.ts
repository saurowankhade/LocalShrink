import type { FileConstraint } from './types';

const UNIT_MULTIPLIER: Record<string, number> = {
  b: 1,
  byte: 1,
  bytes: 1,
  kb: 1024,
  kib: 1024,
  k: 1024,
  mb: 1024 * 1024,
  mib: 1024 * 1024,
  m: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
  gib: 1024 * 1024 * 1024,
};

function toBytes(valueStr: string, unitStr: string): number | undefined {
  const num = Number.parseFloat(valueStr.replace(/,/g, ''));
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const key = unitStr.toLowerCase().replace(/\./g, '');
  const mult = UNIT_MULTIPLIER[key];
  if (!mult) return undefined;
  const bytes = Math.round(num * mult);
  // Sanity bounds: ignore tiny (< 512 bytes except explicit bytes >= 100) or absurd (> 500 MB) matches.
  if (bytes < 100 || bytes > 500 * 1024 * 1024) return undefined;
  return bytes;
}

const SIZE_UNIT_RE = '(?:kib|mib|gib|bytes|byte|kb|mb|gb|b)\\b';

const RANGE_PATTERNS: RegExp[] = [
  // "20 KB to 50 KB", "20KB - 50KB", "20 - 50 KB", "between 10 kb and 200 kb"
  new RegExp(
    `(?:between\\s+)?(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})?\\s*(?:to|and|[-–—~])\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`,
    'gi',
  ),
];

const MAX_PATTERNS: RegExp[] = [
  new RegExp(
    `(?:max(?:imum)?(?:\\.?\\s*(?:file\\s*)?size)?|up\\s*to|upto|not\\s+(?:exceed|more\\s+than|greater\\s+than)|(?:should|must)\\s+be\\s+(?:less\\s+than|under|below|at\\s+most)|less\\s+than|below|under|at\\s+most)\\s*(?:is|of|:|=|<=|≤|<)?\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`,
    'gi',
  ),
  new RegExp(`(?:<=|≤|<)\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`, 'gi'),
];

const NEUTRAL_MAX_PATTERNS: RegExp[] = [
  new RegExp(
    `(?<!min(?:imum)?\\s+)(?<!minimum\\.\\s+)(?:size\\s*limit|file\\s*size|allowed\\s*size|limit)\\s*(?:is|of|:|=)?\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`,
    'gi',
  ),
];

const MIN_PATTERNS: RegExp[] = [
  new RegExp(
    `(?:min(?:imum)?(?:\\.?\\s*(?:file\\s*)?size)?|at\\s+least|not\\s+less\\s+than|(?:should|must)\\s+be\\s+(?:more\\s+than|greater\\s+than|above|at\\s+least))\\s*(?:is|of|:|=|>=|≥|>)?\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`,
    'gi',
  ),
  new RegExp(`(?:>=|≥|>)\\s*(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`, 'gi'),
];

const STANDALONE_SIZE_RE = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(${SIZE_UNIT_RE})`, 'gi');

const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
};

const MIME_TO_LABEL: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
  'image/bmp': 'BMP',
  'image/tiff': 'TIFF',
};

export function parseAcceptAttribute(accept: string): {
  allowedTypes: string[];
  allowedExtensions: string[];
} {
  if (!accept || !accept.trim()) {
    return { allowedTypes: [], allowedExtensions: [] };
  }
  const types = new Set<string>();
  const exts = new Set<string>();

  for (const raw of accept.split(',')) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;
    if (token.startsWith('.')) {
      const ext = token.slice(1);
      exts.add(ext.toUpperCase());
      const mapped = EXT_TO_MIME[ext];
      if (mapped) types.add(mapped);
    } else if (token.includes('/')) {
      types.add(token);
      if (MIME_TO_LABEL[token]) {
        exts.add(MIME_TO_LABEL[token]);
      } else if (token === 'image/*') {
        exts.add('Image');
      }
    }
  }
  return {
    allowedTypes: [...types],
    allowedExtensions: [...exts],
  };
}

function parseFormatsFromText(text: string): {
  allowedTypes: string[];
  allowedExtensions: string[];
} {
  const normalized = text.toLowerCase();
  const types = new Set<string>();
  const exts = new Set<string>();

  const formatMatches: Array<[RegExp, string, string]> = [
    [/\bpdf\b/i, 'application/pdf', 'PDF'],
    [/\bjpe?g\b|\bjpg\b/i, 'image/jpeg', 'JPG'],
    [/\bpng\b/i, 'image/png', 'PNG'],
    [/\bwebp\b/i, 'image/webp', 'WebP'],
  ];

  // Only infer format restriction from text when there is strong format context
  // (e.g. "only", "format", "type", "allowed", "accept", or slash/comma-separated extensions)
  const hasFormatCue =
    /\b(?:only|format|formats|type|types|allowed|accept(?:ed|s)?|file|upload|jpg\s*\/\s*jpeg|pdf\s*\/\s*jp|png\s*\/\s*jp)\b/i.test(
      normalized,
    ) || /\.(?:pdf|jpe?g|png|webp)\b/i.test(normalized);

  if (!hasFormatCue) {
    return { allowedTypes: [], allowedExtensions: [] };
  }

  for (const [re, mime, label] of formatMatches) {
    if (re.test(normalized)) {
      types.add(mime);
      exts.add(label);
    }
  }

  return {
    allowedTypes: [...types],
    allowedExtensions: [...exts],
  };
}

function parseDimensions(text: string): {
  maxWidth?: number;
  maxHeight?: number;
  exactWidth?: number;
  exactHeight?: number;
} {
  // Ignore bare physical units like "3.5 cm x 4.5 cm" unless DPI is explicitly supplied
  const clean = text.replace(/\s+/g, ' ');

  // Pattern: physical dimensions + explicit DPI ("3.5 cm x 4.5 cm at 200 dpi", "35mm × 45mm @ 300 DPI")
  const dpiMatch = clean.match(/(?:@|\bat\b|,|\()\s*(\d{2,3})\s*dpi\b/i);
  if (dpiMatch) {
    const dpi = Number.parseInt(dpiMatch[1], 10);
    const physMatch = clean.match(
      /\b(\d+(?:\.\d+)?)\s*(cm|mm|in(?:ch(?:es)?)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(cm|mm|in(?:ch(?:es)?)?)?\b/i,
    );
    if (dpi >= 72 && dpi <= 1200 && physMatch) {
      const unit2 = (physMatch[4] || physMatch[2]).toLowerCase();
      const unit1 = physMatch[2].toLowerCase();
      const toPx = (val: number, unit: string) => {
        if (unit === 'cm') return Math.round((val / 2.54) * dpi);
        if (unit === 'mm') return Math.round((val / 25.4) * dpi);
        return Math.round(val * dpi);
      };
      const w = toPx(Number.parseFloat(physMatch[1]), unit1);
      const h = toPx(Number.parseFloat(physMatch[3]), unit2);
      if (w >= 20 && w <= 8000 && h >= 20 && h <= 8000) {
        return { exactWidth: w, exactHeight: h };
      }
    }
  }

  // Pattern: width: 200px, height: 230px (or vice-versa)
  const widthMatch = clean.match(/\bwidth\s*[:=-]?\s*(\d{2,4})\s*(?:px|pixels?)\b/i);
  const heightMatch = clean.match(/\bheight\s*[:=-]?\s*(\d{2,4})\s*(?:px|pixels?)\b/i);
  if (widthMatch && heightMatch) {
    const w = Number.parseInt(widthMatch[1], 10);
    const h = Number.parseInt(heightMatch[1], 10);
    const isMax = /\bmax(?:imum)?\b|\bupto\b|\bup\s+to\b/i.test(
      clean.slice(Math.max(0, (widthMatch.index ?? 0) - 20), (widthMatch.index ?? 0) + 10),
    );
    if (w >= 20 && w <= 8000 && h >= 20 && h <= 8000) {
      return isMax ? { maxWidth: w, maxHeight: h } : { exactWidth: w, exactHeight: h };
    }
  }

  // Pattern: "200 x 230 px", "200×230 pixels", "dimensions: 200x230"
  const pairRe = /\b(\d{2,4})\s*(?:px|pixels?)?\s*[x×*]\s*(\d{2,4})\s*(px|pixels?)?\b/gi;
  for (const m of clean.matchAll(pairRe)) {
    const w = Number.parseInt(m[1], 10);
    const h = Number.parseInt(m[2], 10);
    const hasPxUnit = Boolean(m[3]);
    const idx = m.index ?? 0;
    const before = clean.slice(Math.max(0, idx - 32), idx);
    const after = clean.slice(idx, Math.min(clean.length, idx + m[0].length + 12));
    // Reject if physical units follow (cm, mm, in, inch)
    if (/^\s*(?:cm|mm|in(?:ch(?:es)?)?|pt)\b/i.test(after.slice(m[0].length))) {
      continue;
    }
    const hasDimContext = /\b(?:dim(?:ension)?s?|size|resolution|pixel|px|passport|photo|signature|w\s*[x×]\s*h)\b/i.test(
      before,
    );
    if (!hasPxUnit && !hasDimContext) continue;
    if (w < 20 || w > 8000 || h < 20 || h > 8000) continue;

    const isMax = /\b(?:max(?:imum)?|up\s*to|upto|at\s+most|not\s+exceed)\b/i.test(before);
    return isMax ? { maxWidth: w, maxHeight: h } : { exactWidth: w, exactHeight: h };
  }

  return {};
}

function choosePreferredMime(
  allowedTypes: string[],
): FileConstraint['preferredMime'] | undefined {
  if (allowedTypes.length === 0) return undefined;
  if (allowedTypes.length === 1) {
    const t = allowedTypes[0];
    if (
      t === 'image/jpeg' ||
      t === 'image/png' ||
      t === 'image/webp' ||
      t === 'application/pdf'
    ) {
      return t;
    }
    return undefined;
  }
  if (allowedTypes.includes('image/jpeg')) return 'image/jpeg';
  if (allowedTypes.includes('image/webp')) return 'image/webp';
  if (allowedTypes.includes('application/pdf')) return 'application/pdf';
  if (allowedTypes.includes('image/png')) return 'image/png';
  return undefined;
}

export function parseSizeConstraints(
  text: string,
  accept = '',
  attrMaxBytes?: number,
): FileConstraint {
  const normalized = (text || '').replace(/\s+/g, ' ').trim();

  let minBytes: number | undefined;
  let maxBytes: number | undefined;
  let confidence: FileConstraint['confidence'] = 'low';

  if (attrMaxBytes && Number.isFinite(attrMaxBytes) && attrMaxBytes > 0) {
    maxBytes = Math.round(attrMaxBytes);
    confidence = 'high';
  }

  // 1. Explicit range ("20 KB - 50 KB", "between 10KB and 200KB")
  for (const re of RANGE_PATTERNS) {
    re.lastIndex = 0;
    const match = re.exec(normalized);
    if (match) {
      const unit2 = match[4];
      const unit1 = match[2] || unit2;
      const b1 = toBytes(match[1], unit1);
      const b2 = toBytes(match[3], unit2);
      // Guard against "10 - 20 MB" accidentally matching "2024 - 2025" (already guarded by unit2)
      // Also guard against reversed units/invalid ordering
      if (b1 && b2 && b1 < b2) {
        minBytes = b1;
        if (!maxBytes) maxBytes = b2;
        confidence = 'high';
        break;
      }
    }
  }

  // 2. Explicit max ("max 200 KB", "up to 2MB", "≤ 500KB")
  if (!maxBytes) {
    for (const re of MAX_PATTERNS) {
      re.lastIndex = 0;
      const match = re.exec(normalized);
      if (match) {
        const b = toBytes(match[1], match[2]);
        if (b) {
          maxBytes = b;
          confidence = 'high';
          break;
        }
      }
    }
  }

  // 3. Explicit min ("min 20 KB", "at least 10KB", "minimum file size 30 KB")
  if (!minBytes) {
    for (const re of MIN_PATTERNS) {
      re.lastIndex = 0;
      const match = re.exec(normalized);
      if (match) {
        const b = toBytes(match[1], match[2]);
        if (b && (!maxBytes || b < maxBytes)) {
          minBytes = b;
          if (confidence === 'low') confidence = 'high';
          break;
        }
      }
    }
  }

  // 3b. Neutral "file size: 200 KB" / "size limit: 2 MB" when no explicit min/max matched it
  if (!maxBytes) {
    for (const re of NEUTRAL_MAX_PATTERNS) {
      re.lastIndex = 0;
      const match = re.exec(normalized);
      if (match) {
        const b = toBytes(match[1], match[2]);
        if (b && b !== minBytes) {
          maxBytes = b;
          confidence = 'high';
          break;
        }
      }
    }
  }

  // 4. Fallback: if still no maxBytes, look for a single unambiguous size token (e.g., "(200 KB)" or "Photo 50KB")
  // Avoid guessing if there are 3+ unrelated sizes in the text.
  if (!maxBytes && normalized) {
    STANDALONE_SIZE_RE.lastIndex = 0;
    const found: number[] = [];
    for (const m of normalized.matchAll(STANDALONE_SIZE_RE)) {
      const idx = m.index ?? 0;
      const after = normalized.slice(idx + m[0].length, idx + m[0].length + 10);
      // Skip bandwidth / speed units (e.g., "5 MB/s", "100 Kbps")
      if (/^\s*(?:\/|ps\b|per\b)/i.test(after)) continue;
      const b = toBytes(m[1], m[2]);
      if (b) found.push(b);
    }
    if (found.length === 1 && !minBytes) {
      maxBytes = found[0];
      confidence = 'medium';
    } else if (found.length === 2 && !minBytes) {
      const sorted = [...found].sort((a, b) => a - b);
      if (sorted[0] < sorted[1]) {
        minBytes = sorted[0];
        maxBytes = sorted[1];
        confidence = 'medium';
      }
    }
  }

  // Sanity: if minBytes >= maxBytes, discard minBytes
  if (minBytes && maxBytes && minBytes >= maxBytes) {
    minBytes = undefined;
  }

  // Formats: accept attribute wins when concrete, otherwise infer from text
  const acceptParsed = parseAcceptAttribute(accept);
  const textParsed = parseFormatsFromText(normalized);

  const allowedTypes =
    acceptParsed.allowedTypes.length > 0
      ? acceptParsed.allowedTypes
      : textParsed.allowedTypes;
  const allowedExtensions =
    acceptParsed.allowedExtensions.length > 0
      ? acceptParsed.allowedExtensions
      : textParsed.allowedExtensions;

  const dims = parseDimensions(normalized);

  const hasAny =
    maxBytes !== undefined ||
    minBytes !== undefined ||
    dims.exactWidth !== undefined ||
    dims.maxWidth !== undefined ||
    allowedTypes.length > 0;

  return {
    maxBytes,
    minBytes,
    ...dims,
    allowedTypes: allowedTypes.length > 0 ? allowedTypes : undefined,
    allowedExtensions: allowedExtensions.length > 0 ? allowedExtensions : undefined,
    preferredMime: choosePreferredMime(allowedTypes),
    sourceText: normalized ? normalized.slice(0, 220) : undefined,
    source: hasAny ? 'dom' : 'none',
    confidence: hasAny ? confidence : 'low',
  };
}
