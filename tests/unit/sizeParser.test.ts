import { describe, expect, it } from 'vitest';
import { parseAcceptAttribute, parseSizeConstraints } from '../../src/shared/sizeParser';

describe('parseAcceptAttribute', () => {
  it('normalizes extensions and MIME types', () => {
    const res = parseAcceptAttribute('.jpg, .jpeg, application/pdf');
    expect(res.allowedTypes).toContain('image/jpeg');
    expect(res.allowedTypes).toContain('application/pdf');
    expect(res.allowedExtensions).toContain('JPG');
    expect(res.allowedExtensions).toContain('PDF');
  });

  it('handles image/* wildcard', () => {
    const res = parseAcceptAttribute('image/*');
    expect(res.allowedTypes).toEqual(['image/*']);
    expect(res.allowedExtensions).toEqual(['Image']);
  });
});

describe('parseSizeConstraints', () => {
  it('parses Indian government portal photo range + dimensions', () => {
    const c = parseSizeConstraints(
      'Upload Recent Passport Size Photo (20 KB to 50 KB, JPG/JPEG only, Dimensions: 200 x 230 px)',
      '.jpg,.jpeg',
    );
    expect(c.minBytes).toBe(20 * 1024);
    expect(c.maxBytes).toBe(50 * 1024);
    expect(c.exactWidth).toBe(200);
    expect(c.exactHeight).toBe(230);
    expect(c.allowedTypes).toEqual(['image/jpeg']);
    expect(c.source).toBe('dom');
    expect(c.confidence).toBe('high');
  });

  it('parses dash-separated range where only trailing unit is specified', () => {
    const c = parseSizeConstraints('Signature size: 10 - 20 KB (140×60 pixels)');
    expect(c.minBytes).toBe(10 * 1024);
    expect(c.maxBytes).toBe(20 * 1024);
    expect(c.exactWidth).toBe(140);
    expect(c.exactHeight).toBe(60);
  });

  it('parses "between X and Y"', () => {
    const c = parseSizeConstraints('File size should be between 50kb and 300kb.');
    expect(c.minBytes).toBe(50 * 1024);
    expect(c.maxBytes).toBe(300 * 1024);
  });

  it('parses max-only phrasings across portals', () => {
    const cases: Array<[string, number]> = [
      ['Maximum file size: 2 MB', 2 * 1024 * 1024],
      ['Max. size 200KB PDF only', 200 * 1024],
      ['Up to 500 KB allowed', 500 * 1024],
      ['upto 1.5MB', Math.round(1.5 * 1024 * 1024)],
      ['File size must not exceed 300 KB', 300 * 1024],
      ['Should be less than 1 MB', 1024 * 1024],
      ['≤ 250 KB', 250 * 1024],
      ['<= 100kb', 100 * 1024],
      ['Under 50KB', 50 * 1024],
      ['Below 2MB', 2 * 1024 * 1024],
    ];
    for (const [text, expected] of cases) {
      const c = parseSizeConstraints(text);
      expect(c.maxBytes, `Failed for: "${text}"`).toBe(expected);
    }
  });

  it('parses min-only and separate min/max phrasings', () => {
    const minOnly = parseSizeConstraints('Minimum file size 30 KB');
    expect(minOnly.minBytes).toBe(30 * 1024);
    expect(minOnly.maxBytes).toBeUndefined();

    const both = parseSizeConstraints('Minimum file size 20 KB, maximum file size 50 KB');
    expect(both.minBytes).toBe(20 * 1024);
    expect(both.maxBytes).toBe(50 * 1024);

    const neutral = parseSizeConstraints('File size: 200 KB');
    expect(neutral.maxBytes).toBe(200 * 1024);
    expect(neutral.minBytes).toBeUndefined();
  });

  it('does NOT misinterpret physical units like 3.5 cm x 4.5 cm as pixels', () => {
    const c = parseSizeConstraints('Photo 3.5 cm x 4.5 cm, max 50 KB');
    expect(c.exactWidth).toBeUndefined();
    expect(c.exactHeight).toBeUndefined();
    expect(c.maxBytes).toBe(50 * 1024);
  });

  it('converts physical units to pixels when DPI is explicitly specified', () => {
    const cm = parseSizeConstraints('Photo 3.5 cm x 4.5 cm @ 200 dpi, max 50 KB');
    expect(cm.exactWidth).toBe(276);
    expect(cm.exactHeight).toBe(354);
    expect(cm.maxBytes).toBe(50 * 1024);

    const mm = parseSizeConstraints('ID photo 35mm × 45mm at 300 DPI');
    expect(mm.exactWidth).toBe(413);
    expect(mm.exactHeight).toBe(531);
  });

  it('parses explicit width/height labels', () => {
    const c = parseSizeConstraints('Max width: 800px, height: 600px, file size <= 500 KB');
    expect(c.maxWidth).toBe(800);
    expect(c.maxHeight).toBe(600);
    expect(c.maxBytes).toBe(500 * 1024);
  });

  it('infers PDF format restriction from text when accept attribute is missing', () => {
    const c = parseSizeConstraints('Upload Aadhaar Card (PDF only, max 200 KB)');
    expect(c.allowedTypes).toEqual(['application/pdf']);
    expect(c.maxBytes).toBe(200 * 1024);
  });

  it('gives priority to accept attribute over loose text', () => {
    const c = parseSizeConstraints('Upload PDF or image, max 500 KB', 'application/pdf');
    expect(c.allowedTypes).toEqual(['application/pdf']);
  });

  it('returns source="none" when no limit or format cue exists', () => {
    const c = parseSizeConstraints('Upload supporting document (optional)');
    expect(c.source).toBe('none');
    expect(c.maxBytes).toBeUndefined();
    expect(c.minBytes).toBeUndefined();
    expect(c.allowedTypes).toBeUndefined();
  });

  it('ignores bandwidth speeds like MB/s', () => {
    const c = parseSizeConstraints('Connection speed 5 MB/s recommended');
    expect(c.source).toBe('none');
    expect(c.maxBytes).toBeUndefined();
  });

  it('honors explicit attribute maxBytes', () => {
    const c = parseSizeConstraints('Upload doc', '.pdf', 150 * 1024);
    expect(c.maxBytes).toBe(150 * 1024);
    expect(c.confidence).toBe('high');
  });

  it('handles en-dash and em-dash ranges with mixed units (500 KB – 2 MB)', () => {
    const c = parseSizeConstraints('Upload scan (500 KB – 2 MB)');
    expect(c.minBytes).toBe(500 * 1024);
    expect(c.maxBytes).toBe(2 * 1024 * 1024);
  });

  it('parses trailing max/min keywords, spelled-out units, and compact units', () => {
    const cases: Array<[string, number | undefined, number | undefined]> = [
      ['200 KB max', undefined, 200 * 1024],
      ['2 MB maximum allowed', undefined, 2 * 1024 * 1024],
      ['500KB or less', undefined, 500 * 1024],
      ['Resume (500KB or less, PDF)', undefined, 500 * 1024],
      ['1 MB limit', undefined, 1024 * 1024],
      ['File cannot exceed 350 kilobytes', undefined, 350 * 1024],
      ['Max upload size: 2 megabytes', undefined, 2 * 1024 * 1024],
      ['max 500K', undefined, 500 * 1024],
      ['max 2M', undefined, 2 * 1024 * 1024],
      ['20 KB minimum', 20 * 1024, undefined],
      ['50 KB or more', 50 * 1024, undefined],
      ['from 20 KB to 50 KB', 20 * 1024, 50 * 1024],
      ['20 kilobytes to 50 kilobytes', 20 * 1024, 50 * 1024],
      ['20 KB <= size <= 50 KB', 20 * 1024, 50 * 1024],
      ['Must not be less than 15 KB and not exceed 45 KB', 15 * 1024, 45 * 1024],
    ];
    for (const [text, expectedMin, expectedMax] of cases) {
      const c = parseSizeConstraints(text);
      expect(c.minBytes, `minBytes failed for "${text}"`).toBe(expectedMin);
      expect(c.maxBytes, `maxBytes failed for "${text}"`).toBe(expectedMax);
    }
  });

  it('parses alternate pixel dimension formats', () => {
    const by = parseSizeConstraints('Passport photo 200 by 230 pixels');
    expect(by.exactWidth).toBe(200);
    expect(by.exactHeight).toBe(230);

    const wh = parseSizeConstraints('Signature W: 140px H: 60px, 10-20 KB');
    expect(wh.exactWidth).toBe(140);
    expect(wh.exactHeight).toBe(60);

    const trailingPx = parseSizeConstraints('width 200 x height 230 px');
    expect(trailingPx.exactWidth).toBe(200);
    expect(trailingPx.exactHeight).toBe(230);

    const whCompact = parseSizeConstraints('Photo 200W x 230H');
    expect(whCompact.exactWidth).toBe(200);
    expect(whCompact.exactHeight).toBe(230);
  });
});
