import { describe, expect, it } from 'vitest';
import { base64ToUint8, concatChunks, splitIntoChunks, uint8ToBase64 } from '../../src/shared/base64';
import { describeConstraint, formatBytes, formatSavings, replaceFileExtension } from '../../src/shared/format';

describe('base64 chunk helpers', () => {
  it('round-trips arbitrary binary buffers across multiple chunks', () => {
    const original = new Uint8Array(5000);
    for (let i = 0; i < original.length; i++) original[i] = (i * 31 + 17) & 0xff;

    const single = base64ToUint8(uint8ToBase64(original));
    expect(Array.from(single)).toEqual(Array.from(original));

    const chunks = splitIntoChunks(original, 1024);
    expect(chunks.length).toBe(5);
    const merged = concatChunks(chunks);
    expect(Array.from(merged)).toEqual(Array.from(original));
  });

  it('handles empty buffer', () => {
    const chunks = splitIntoChunks(new Uint8Array(0));
    expect(concatChunks(chunks).length).toBe(0);
  });
});

describe('format helpers', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(20 * 1024)).toBe('20 KB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
  });

  it('formats savings percentages', () => {
    expect(formatSavings(1000, 250)).toBe('-75%');
    expect(formatSavings(500, 500)).toBe('0%');
  });

  it('describes constraints concisely', () => {
    expect(
      describeConstraint({
        source: 'dom',
        confidence: 'high',
        minBytes: 20 * 1024,
        maxBytes: 50 * 1024,
        exactWidth: 200,
        exactHeight: 230,
        allowedExtensions: ['JPG'],
      }),
    ).toBe('20 KB – 50 KB · 200×230 px · JPG');
  });

  it('replaces file extension safely', () => {
    expect(replaceFileExtension('my.photo.png', 'image/jpeg')).toBe('my.photo.jpg');
    expect(replaceFileExtension('scan', 'application/pdf')).toBe('scan.pdf');
  });
});
