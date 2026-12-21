import type { SavedOverride } from './types';

export interface PortalPreset {
  id: string;
  label: string;
  hint: string;
  override: Omit<SavedOverride, 'key' | 'updatedAt'>;
}

export const PORTAL_PRESETS: PortalPreset[] = [
  {
    id: 'photo-20-50',
    label: 'Photo',
    hint: '20–50 KB · 200×230 px · JPG',
    override: {
      minBytes: 20 * 1024,
      maxBytes: 50 * 1024,
      exactWidth: 200,
      exactHeight: 230,
      allowedTypes: ['image/jpeg'],
    },
  },
  {
    id: 'sig-10-20',
    label: 'Signature',
    hint: '10–20 KB · 140×60 px · JPG',
    override: {
      minBytes: 10 * 1024,
      maxBytes: 20 * 1024,
      exactWidth: 140,
      exactHeight: 60,
      allowedTypes: ['image/jpeg'],
    },
  },
  {
    id: 'pdf-200',
    label: 'PDF ≤ 200 KB',
    hint: 'Aadhaar / ID card',
    override: {
      maxBytes: 200 * 1024,
      allowedTypes: ['application/pdf'],
    },
  },
  {
    id: 'pdf-300',
    label: 'PDF ≤ 300 KB',
    hint: 'PAN / Certificates',
    override: {
      maxBytes: 300 * 1024,
      allowedTypes: ['application/pdf'],
    },
  },
  {
    id: 'pdf-1024',
    label: 'PDF ≤ 1 MB',
    hint: 'Passport / Multi-page',
    override: {
      maxBytes: 1024 * 1024,
      allowedTypes: ['application/pdf'],
    },
  },
];
