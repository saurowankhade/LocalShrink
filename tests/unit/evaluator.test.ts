import { describe, expect, it } from 'vitest';
import { evaluateFile, safeTargetBytes } from '../../src/shared/evaluator';
import type { FileConstraint } from '../../src/shared/types';

describe('evaluateFile', () => {
  it('passes through untouched when no constraint exists', () => {
    const c: FileConstraint = { source: 'none', confidence: 'low' };
    const res = evaluateFile({ name: 'scan.pdf', type: 'application/pdf', size: 5_000_000 }, c);
    expect(res.action).toBe('pass');
  });

  it('passes through untouched when file already meets size, format, and dimension limits', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      minBytes: 20 * 1024,
      maxBytes: 50 * 1024,
      exactWidth: 200,
      exactHeight: 230,
      allowedTypes: ['image/jpeg'],
    };
    const res = evaluateFile(
      { name: 'photo.jpg', type: 'image/jpeg', size: 35 * 1024, width: 200, height: 230 },
      c,
    );
    expect(res.action).toBe('pass');
  });

  it('triggers compress when file exceeds maxBytes', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 200 * 1024,
      allowedTypes: ['application/pdf'],
    };
    const res = evaluateFile(
      { name: 'aadhaar.pdf', type: 'application/pdf', size: 450 * 1024 },
      c,
    );
    expect(res.action).toBe('compress');
    expect(res.reasons.join(' ')).toContain('size');
  });

  it('boosts size instead of warning when compressible file is below minBytes', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      minBytes: 20 * 1024,
      maxBytes: 50 * 1024,
      allowedTypes: ['image/jpeg'],
    };
    const res = evaluateFile({ name: 'tiny.jpg', type: 'image/jpeg', size: 12 * 1024 }, c);
    expect(res.action).toBe('boost');

    const pdfC: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      minBytes: 50 * 1024,
      maxBytes: 200 * 1024,
      allowedTypes: ['application/pdf'],
    };
    expect(evaluateFile({ name: 'tiny.pdf', type: 'application/pdf', size: 10 * 1024 }, pdfC).action).toBe('boost');
  });

  it('warns without modifying when unsupported file type is below minBytes', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      minBytes: 20 * 1024,
      maxBytes: 50 * 1024,
    };
    const res = evaluateFile({ name: 'tiny.zip', type: 'application/zip', size: 5 * 1024 }, c);
    expect(res.action).toBe('warn-under-min');
  });

  it('triggers format conversion when small PNG is uploaded into JPEG-only input', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 50 * 1024,
      allowedTypes: ['image/jpeg'],
    };
    const res = evaluateFile({ name: 'photo.png', type: 'image/png', size: 25 * 1024 }, c);
    expect(res.action).toBe('compress');
    expect(res.targetMime).toBe('image/jpeg');
  });

  it('triggers resize when small JPEG has wrong exact dimensions', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 50 * 1024,
      exactWidth: 200,
      exactHeight: 230,
      allowedTypes: ['image/jpeg'],
    };
    const res = evaluateFile(
      { name: 'photo.jpg', type: 'image/jpeg', size: 30 * 1024, width: 1000, height: 1150 },
      c,
    );
    expect(res.action).toBe('compress');
    expect(res.needsResize).toBe(true);
    expect(res.targetWidth).toBe(200);
    expect(res.targetHeight).toBe(230);
  });

  it('converts image into PDF when input only accepts PDF', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 200 * 1024,
      allowedTypes: ['application/pdf'],
    };
    const res = evaluateFile(
      { name: 'id_card.jpg', type: 'image/jpeg', size: 120 * 1024 },
      c,
    );
    expect(res.action).toBe('compress');
    expect(res.targetMime).toBe('application/pdf');
    expect(res.reasons.join(' ')).toContain('PDF');
  });

  it('converts PDF into image when input only accepts image formats', () => {
    const jpgOnly: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      minBytes: 20 * 1024,
      maxBytes: 50 * 1024,
      exactWidth: 200,
      exactHeight: 230,
      allowedTypes: ['image/jpeg'],
    };
    const r1 = evaluateFile({ name: 'photo.pdf', type: 'application/pdf', size: 40 * 1024 }, jpgOnly);
    expect(r1.action).toBe('compress');
    expect(r1.targetMime).toBe('image/jpeg');

    const pngOnly: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 100 * 1024,
      allowedTypes: ['image/png'],
    };
    expect(evaluateFile({ name: 'doc.pdf', type: 'application/pdf', size: 50 * 1024 }, pngOnly).targetMime).toBe('image/png');

    const webpOnly: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 100 * 1024,
      allowedTypes: ['image/webp'],
    };
    expect(evaluateFile({ name: 'doc.pdf', type: 'application/pdf', size: 50 * 1024 }, webpOnly).targetMime).toBe('image/webp');

    const anyImg: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 100 * 1024,
      allowedTypes: ['image/*'],
    };
    expect(evaluateFile({ name: 'doc.pdf', type: 'application/pdf', size: 50 * 1024 }, anyImg).targetMime).toBe('image/jpeg');
  });

  it('marks unconvertible mismatched formats as unsupported', () => {
    const c: FileConstraint = {
      source: 'dom',
      confidence: 'high',
      maxBytes: 200 * 1024,
      allowedTypes: ['application/pdf'],
    };
    const res = evaluateFile(
      { name: 'archive.zip', type: 'application/zip', size: 500 * 1024 },
      c,
    );
    expect(res.action).toBe('unsupported');
  });

  it('computes safeTargetBytes below both decimal (1000) and binary (1024) limits', () => {
    const target = safeTargetBytes(200 * 1024);
    expect(target).toBeLessThan(200 * 1000);
    expect(target).toBeLessThan(200 * 1024);
  });
});
