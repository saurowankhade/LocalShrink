import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  computeBoostTargetBytes,
  crc32,
  padJpegWithComSegments,
  padPdfWithXmpMetadata,
  padPngWithTextChunk,
  padWebpWithJunkChunk,
} from '../../src/compression/sizeBooster';

function makeMinimalJpeg(): Uint8Array {
  // Minimal synthetic SOI + APP0(JFIF) + SOS + scan byte + EOI structure for marker tests
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 len=16
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, // SOS
    0xaa, 0xbb, 0xcc,
    0xff, 0xd9, // EOI
  ]);
}

function makeMinimalPng(): Uint8Array {
  // Signature + tiny valid IHDR + IEND structure for chunk insertion tests
  return new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 0x90, 0x77, 0x53, 0xde,
    0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82,
  ]);
}

function makeMinimalWebp(): Uint8Array {
  // RIFF size=12 WEBP + 4-byte VP8 chunk header (even)
  const buf = new Uint8Array(20);
  buf.set(new TextEncoder().encode('RIFF'), 0);
  buf[4] = 12; // 20 - 8
  buf.set(new TextEncoder().encode('WEBP'), 8);
  buf.set(new TextEncoder().encode('VP8 '), 12);
  buf[16] = 0;
  return buf;
}

describe('computeBoostTargetBytes', () => {
  it('stays safely above minBytes and below decimal/binary maxBytes', () => {
    const t = computeBoostTargetBytes(20 * 1024, 50 * 1024);
    expect(t).toBeGreaterThan(20 * 1024);
    expect(t).toBeLessThan(50 * 1000);

    const tight = computeBoostTargetBytes(10 * 1024, 20 * 1024);
    expect(tight).toBeGreaterThan(10 * 1024);
    expect(tight).toBeLessThan(20 * 1000);
  });

  it('adds a buffer when only minBytes is provided', () => {
    const t = computeBoostTargetBytes(25 * 1024);
    expect(t).toBeGreaterThan(25 * 1024);
  });
});

describe('padJpegWithComSegments', () => {
  it('inserts valid COM segment(s) before SOS while preserving APP0 and EOI', () => {
    const src = makeMinimalJpeg();
    const out = padJpegWithComSegments(src, 12 * 1024);
    expect(out.length).toBe(12 * 1024);
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[2]).toBe(0xff);
    expect(out[3]).toBe(0xe0); // APP0 untouched at offset 2
    expect(out[out.length - 2]).toBe(0xff);
    expect(out[out.length - 1]).toBe(0xd9); // EOI intact
  });

  it('splits into multiple COM segments when padding exceeds 65535 bytes', () => {
    const src = makeMinimalJpeg();
    const target = 140 * 1024;
    const out = padJpegWithComSegments(src, target);
    expect(out.length).toBe(target);
    // Walk all markers cleanly from SOI to EOI
    let pos = 2;
    let comCount = 0;
    while (pos < out.length) {
      expect(out[pos]).toBe(0xff);
      const marker = out[pos + 1];
      if (marker === 0xda) break;
      if (marker === 0xfe) comCount++;
      const segLen = (out[pos + 2] << 8) | out[pos + 3];
      pos += 2 + segLen;
    }
    expect(comCount).toBeGreaterThanOrEqual(3);
  });
});

describe('padPngWithTextChunk', () => {
  it('inserts valid tEXt chunk with accurate CRC-32 before IEND', () => {
    const src = makeMinimalPng();
    const out = padPngWithTextChunk(src, 15 * 1024);
    expect(out.length).toBe(15 * 1024);
    // Verify last chunk is still IEND
    const iendType = String.fromCharCode(...out.subarray(out.length - 8, out.length - 4));
    expect(iendType).toBe('IEND');

    // Walk chunks & check CRC of tEXt chunk
    let pos = 8;
    let foundText = false;
    while (pos + 12 <= out.length) {
      const len =
        ((out[pos] << 24) >>> 0) + (out[pos + 1] << 16) + (out[pos + 2] << 8) + out[pos + 3];
      const type = String.fromCharCode(...out.subarray(pos + 4, pos + 8));
      const storedCrc =
        ((out[pos + 8 + len] << 24) >>> 0) +
        (out[pos + 9 + len] << 16) +
        (out[pos + 10 + len] << 8) +
        out[pos + 11 + len];
      if (type === 'tEXt') {
        foundText = true;
        expect(crc32(out.subarray(pos + 4, pos + 8 + len))).toBe(storedCrc);
      }
      pos += 12 + len;
    }
    expect(foundText).toBe(true);
  });
});

describe('padWebpWithJunkChunk', () => {
  it('appends RIFF JUNK chunk and updates RIFF header length accurately', () => {
    const src = makeMinimalWebp();
    const out = padWebpWithJunkChunk(src, 8192);
    expect(out.length).toBe(8192);
    const riffSize =
      out[4] + (out[5] << 8) + (out[6] << 16) + ((out[7] << 24) >>> 0);
    expect(riffSize).toBe(out.length - 8);
    expect(String.fromCharCode(...out.subarray(20, 24))).toBe('JUNK');
  });
});

describe('padPdfWithXmpMetadata', () => {
  it('pads a small valid PDF to exact target size using XMP metadata while staying valid', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([300, 200]);
    page.drawText('Tiny valid PDF', { x: 20, y: 120, size: 14, font });
    const tiny = await doc.save();
    expect(tiny.length).toBeLessThan(20 * 1024);

    const target = 24 * 1024;
    const padded = await padPdfWithXmpMetadata(tiny, target);
    expect(padded.length).toBe(target);

    const reloaded = await PDFDocument.load(padded);
    expect(reloaded.getPageCount()).toBe(1);
    const text = new TextDecoder().decode(padded);
    expect(text).toContain('<?xpacket begin=');
    expect(text).toContain('<?xpacket end="w"?>');
  });
});
