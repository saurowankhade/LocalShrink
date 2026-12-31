export type ConstraintSource = 'dom' | 'override' | 'none';
export type ConstraintConfidence = 'high' | 'medium' | 'low';

export interface FileConstraint {
  maxBytes?: number;
  minBytes?: number;
  maxWidth?: number;
  maxHeight?: number;
  exactWidth?: number;
  exactHeight?: number;
  /** Lowercase normalized MIME types (e.g. 'image/jpeg', 'application/pdf') or wildcard 'image/*'. */
  allowedTypes?: string[];
  /** Human-readable format labels (e.g. ['JPG', 'JPEG']). */
  allowedExtensions?: string[];
  /** Preferred output MIME when converting. */
  preferredMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  sourceText?: string;
  source: ConstraintSource;
  confidence: ConstraintConfidence;
}

export interface FileLike {
  name: string;
  type: string;
  size: number;
  width?: number;
  height?: number;
}

export type EvaluationAction = 'pass' | 'compress' | 'boost' | 'warn-under-min' | 'unsupported';

export interface EvaluationResult {
  action: EvaluationAction;
  reasons: string[];
  targetMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  needsResize: boolean;
  targetWidth?: number;
  targetHeight?: number;
  message: string;
}

export interface CompressionJobMeta {
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
}

export interface CompressionOptions {
  maxBytes?: number;
  minBytes?: number;
  targetWidth?: number;
  targetHeight?: number;
  exactDimensions?: boolean;
  targetMime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  /** Allow Tier 2 PDF rasterization if Tier 1 cannot meet maxBytes. Defaults to true. */
  allowRasterize?: boolean;
  /** Optional explicit max quality (0.1 - 0.95) for manual mode. */
  manualQuality?: number;
}

export interface CompressionResultMeta {
  name: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  width?: number;
  height?: number;
  strategy: string;
  rasterized?: boolean;
  metLimit: boolean;
  skipped?: boolean;
  warning?: string;
}

export interface CompressionResult extends CompressionResultMeta {
  bytes: Uint8Array;
}

export interface CompressionProgress {
  jobId: string;
  status: 'uploading' | 'running' | 'done' | 'error';
  stage: string;
  percent: number;
  error?: string;
  resultMeta?: CompressionResultMeta;
  totalResultChunks?: number;
}

export interface SavedOverride {
  key: string;
  label?: string;
  maxBytes?: number;
  minBytes?: number;
  exactWidth?: number;
  exactHeight?: number;
  allowedTypes?: string[];
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  timestamp: number;
  host: string;
  fileName: string;
  mime: string;
  originalSize: number;
  compressedSize: number;
  strategy: string;
  rasterized?: boolean;
  metLimit: boolean;
}

export interface StorageData {
  enabled: boolean;
  disabledHosts: string[];
  overrides: Record<string, Record<string, SavedOverride>>;
  history: HistoryEntry[];
  allowPdfRasterize: boolean;
}

export interface DetectedInputSummary {
  id: string;
  label: string;
  accept: string;
  constraint: FileConstraint;
  lastFile?: {
    name: string;
    originalSize: number;
    compressedSize?: number;
    status: string;
  };
}

export type BackgroundRequest =
  | { target: 'background'; type: 'ENSURE_OFFSCREEN' }
  | { target: 'background'; type: 'GET_STATE'; host?: string }
  | { target: 'background'; type: 'SET_ENABLED'; enabled: boolean }
  | { target: 'background'; type: 'SET_HOST_ENABLED'; host: string; enabled: boolean }
  | { target: 'background'; type: 'SET_ALLOW_RASTERIZE'; allow: boolean }
  | { target: 'background'; type: 'SAVE_OVERRIDE'; host: string; override: SavedOverride }
  | { target: 'background'; type: 'DELETE_OVERRIDE'; host: string; key: string }
  | { target: 'background'; type: 'LOG_HISTORY'; entry: HistoryEntry }
  | { target: 'background'; type: 'CLEAR_HISTORY' };

export type OffscreenRequest =
  | {
      target: 'offscreen';
      type: 'COMPRESS_UPLOAD_CHUNK';
      jobId: string;
      chunkIndex: number;
      totalChunks: number;
      data: string;
    }
  | {
      target: 'offscreen';
      type: 'COMPRESS_START';
      jobId: string;
      meta: CompressionJobMeta;
      options: CompressionOptions;
    }
  | { target: 'offscreen'; type: 'COMPRESS_STATUS'; jobId: string }
  | {
      target: 'offscreen';
      type: 'COMPRESS_DOWNLOAD_CHUNK';
      jobId: string;
      chunkIndex: number;
    }
  | { target: 'offscreen'; type: 'COMPRESS_RELEASE'; jobId: string }
  | { target: 'offscreen'; type: 'PING' };

export type ContentRequest =
  | { target: 'content'; type: 'LIST_INPUTS' }
  | { target: 'content'; type: 'REFRESH_SETTINGS' };
