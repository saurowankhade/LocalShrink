import { PDFDocument, PDFName } from 'pdf-lib';
import { safeTargetBytes } from '../shared/evaluator';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Computes a safe target byte size strictly above `minBytes` (clearing both 1000- and
 * 1024-byte checks) and safely below `maxBytes` (when specified).
 */
export function computeBoostTargetBytes(minBytes: number, maxBytes?: number): number {
  const desiredBuffer = Math.max(1024, Math.round(minBytes * 0.1));
  if (maxBytes === undefined) {
    return minBytes + desiredBuffer;
  }
  const ceiling = safeTargetBytes(maxBytes);
  if (ceiling <= minBytes) {
    return Math.max(minBytes, Math.floor((minBytes + maxBytes) / 2));
  }
  const room = ceiling - minBytes;
  const step = Math.min(desiredBuffer, Math.max(256, Math.round(room * 0.35)));
  return Math.min(ceiling, minBytes + step);
}

/**
 * Inserts ISO/IEC 10918-1 compliant JPEG COM (0xFFFE) segments right before SOS (0xFFDA),
 * keeping JFIF/EXIF headers at offset 2 intact and never appending trailing bytes after EOI.
 */
export function padJpegWithComSegments(jpeg: Uint8Array, targetBytes: number): Uint8Array {
  if (jpeg.length >= targetBytes) return jpeg;
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;

  const needed = targetBytes - jpeg.length;
  if (needed < 4) return jpeg;

  // Walk markers to locate SOS (0xFFDA) so APP0/APP1/EXIF stays untouched at the start
  let insertAt = -1;
  let pos = 2;
  while (pos + 3 < jpeg.length) {
    if (jpeg[pos] !== 0xff) break;
    // Skip fill 0xFF bytes
    while (pos < jpeg.length && jpeg[pos] === 0xff) pos++;
    if (pos >= jpeg.length) break;
    const marker = jpeg[pos];
    pos++;
    if (marker === 0xda || marker === 0xd9) {
      insertAt = pos - 2;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue; // Standalone marker without length
    }
    if (pos + 1 >= jpeg.length) break;
    const segLen = (jpeg[pos] << 8) | jpeg[pos + 1];
    if (segLen < 2) break;
    pos += segLen;
  }

  if (insertAt < 2) return jpeg;

  // Build one or more COM segments whose total byte length equals `needed`
  // Each COM segment is 4 overhead bytes (FF FE lenHi lenLo) + payload (0..65533 bytes)
  const segments: Uint8Array[] = [];
  let remaining = needed;
  while (remaining >= 4) {
    const segTotal = Math.min(remaining, 65535);
    let payloadLen = segTotal - 4;
    if (remaining - segTotal > 0 && remaining - segTotal < 4) {
      // Avoid leaving a 1..3 byte tail that cannot form a valid COM segment
      payloadLen -= 4 - (remaining - segTotal);
    }
    const seg = new Uint8Array(4 + payloadLen);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    const fieldLen = payloadLen + 2;
    seg[2] = (fieldLen >>> 8) & 0xff;
    seg[3] = fieldLen & 0xff;
    seg.fill(0x20, 4); // ASCII spaces (harmless valid comment bytes)
    segments.push(seg);
    remaining -= seg.length;
  }

  const extraLen = segments.reduce((sum, s) => sum + s.length, 0);
  const out = new Uint8Array(jpeg.length + extraLen);
  out.set(jpeg.subarray(0, insertAt), 0);
  let cursor = insertAt;
  for (const s of segments) {
    out.set(s, cursor);
    cursor += s.length;
  }
  out.set(jpeg.subarray(insertAt), cursor);
  return out;
}

/**
 * Inserts a valid PNG ancillary `tEXt` chunk with a verified IEEE CRC-32 right before `IEND`.
 */
export function padPngWithTextChunk(png: Uint8Array, targetBytes: number): Uint8Array {
  if (png.length >= targetBytes) return png;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (png.length < 20 || !sig.every((b, i) => png[i] === b)) return png;

  // Locate IEND chunk start
  let pos = 8;
  let iendOffset = -1;
  while (pos + 12 <= png.length) {
    const len =
      ((png[pos] << 24) >>> 0) + (png[pos + 1] << 16) + (png[pos + 2] << 8) + png[pos + 3];
    const type = String.fromCharCode(png[pos + 4], png[pos + 5], png[pos + 6], png[pos + 7]);
    if (type === 'IEND') {
      iendOffset = pos;
      break;
    }
    pos += 12 + len;
  }
  if (iendOffset < 8) return png;

  const keyword = new TextEncoder().encode('Comment\0'); // 8 bytes
  const overhead = 12 + keyword.length; // 4 len + 4 type + keyword + 4 CRC
  const needed = targetBytes - png.length;
  if (needed < 12) return png;

  const padLen = Math.max(0, needed - overhead);
  const dataLen = keyword.length + padLen;
  const typeAndData = new Uint8Array(4 + dataLen);
  typeAndData[0] = 0x74; // 't'
  typeAndData[1] = 0x45; // 'E'
  typeAndData[2] = 0x58; // 'X'
  typeAndData[3] = 0x74; // 't'
  typeAndData.set(keyword, 4);
  typeAndData.fill(0x20, 4 + keyword.length);

  const checksum = crc32(typeAndData);
  const chunk = new Uint8Array(12 + dataLen);
  chunk[0] = (dataLen >>> 24) & 0xff;
  chunk[1] = (dataLen >>> 16) & 0xff;
  chunk[2] = (dataLen >>> 8) & 0xff;
  chunk[3] = dataLen & 0xff;
  chunk.set(typeAndData, 4);
  chunk[4 + 4 + dataLen] = (checksum >>> 24) & 0xff;
  chunk[4 + 4 + dataLen + 1] = (checksum >>> 16) & 0xff;
  chunk[4 + 4 + dataLen + 2] = (checksum >>> 8) & 0xff;
  chunk[4 + 4 + dataLen + 3] = checksum & 0xff;

  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(png.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

/**
 * Appends a valid RIFF `JUNK` padding chunk to a WebP file and updates the RIFF header size.
 */
export function padWebpWithJunkChunk(webp: Uint8Array, targetBytes: number): Uint8Array {
  if (webp.length >= targetBytes) return webp;
  if (webp.length < 12) return webp;
  const riff = String.fromCharCode(webp[0], webp[1], webp[2], webp[3]);
  const format = String.fromCharCode(webp[8], webp[9], webp[10], webp[11]);
  if (riff !== 'RIFF' || format !== 'WEBP') return webp;

  const needed = targetBytes - webp.length;
  if (needed < 8) return webp;

  // RIFF chunk payloads must be even-sized (pad byte included in total file size if needed)
  let payloadLen = needed - 8;
  const padByte = payloadLen % 2 === 1 ? 1 : 0;
  if (padByte) payloadLen -= 1;
  if (payloadLen < 0) return webp;

  const chunk = new Uint8Array(8 + payloadLen + padByte);
  chunk[0] = 0x4a; // 'J'
  chunk[1] = 0x55; // 'U'
  chunk[2] = 0x4e; // 'N'
  chunk[3] = 0x4b; // 'K'
  chunk[4] = payloadLen & 0xff;
  chunk[5] = (payloadLen >>> 8) & 0xff;
  chunk[6] = (payloadLen >>> 16) & 0xff;
  chunk[7] = (payloadLen >>> 24) & 0xff;
  chunk.fill(0x20, 8, 8 + payloadLen);

  const out = new Uint8Array(webp.length + chunk.length);
  out.set(webp, 0);
  out.set(chunk, webp.length);
  const newRiffSize = out.length - 8;
  out[4] = newRiffSize & 0xff;
  out[5] = (newRiffSize >>> 8) & 0xff;
  out[6] = (newRiffSize >>> 16) & 0xff;
  out[7] = (newRiffSize >>> 24) & 0xff;
  return out;
}

export function padImageBytes(
  bytes: Uint8Array,
  mime: string,
  targetBytes: number,
): Uint8Array {
  if (bytes.length >= targetBytes) return bytes;
  if (mime === 'image/jpeg') return padJpegWithComSegments(bytes, targetBytes);
  if (mime === 'image/png') return padPngWithTextChunk(bytes, targetBytes);
  if (mime === 'image/webp') return padWebpWithJunkChunk(bytes, targetBytes);
  return bytes;
}

function buildXmpPacket(padSpaces: number): Uint8Array {
  const head =
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/>' +
    '</x:xmpmeta>';
  const tail = '<?xpacket end="w"?>';
  const body = padSpaces > 0 ? ' '.repeat(padSpaces) : '';
  return new TextEncoder().encode(head + body + tail);
}

/**
 * Increases a PDF's size cleanly using an uncompressed Adobe XMP Metadata packet
 * (whitespace padding is explicitly allowed by ISO 16684-1 / PDF spec ISO 32000-1).
 */
export async function padPdfWithXmpMetadata(
  pdfBytes: Uint8Array,
  targetBytes: number,
): Promise<Uint8Array> {
  if (pdfBytes.length >= targetBytes) return pdfBytes;

  const doc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: false,
    updateMetadata: false,
  });

  // Pass 1: attach minimal XMP stream to measure exact wrapper overhead
  const basePacket = buildXmpPacket(0);
  const attachPacket = (packet: Uint8Array) => {
    const stream = doc.context.stream(packet, {
      Type: PDFName.of('Metadata'),
      Subtype: PDFName.of('XML'),
    });
    const ref = doc.context.register(stream);
    doc.catalog.set(PDFName.of('Metadata'), ref);
    return ref;
  };

  const ref1 = attachPacket(basePacket);
  const baseOut = await doc.save({ useObjectStreams: false, addDefaultPage: false });
  if (baseOut.length >= targetBytes) {
    return baseOut;
  }

  // Pass 2: replace the same indirect object with exact padding length
  let padLen = Math.max(0, targetBytes - baseOut.length);
  const replacePacket = (spaces: number) => {
    const packet = buildXmpPacket(spaces);
    const stream = doc.context.stream(packet, {
      Type: PDFName.of('Metadata'),
      Subtype: PDFName.of('XML'),
    });
    doc.context.assign(ref1, stream);
  };

  replacePacket(padLen);
  let out = await doc.save({ useObjectStreams: false, addDefaultPage: false });

  // Account for digit-count growth of the PDF `/Length` value (1-3 bytes)
  if (out.length !== targetBytes && padLen > 0) {
    const diff = targetBytes - out.length;
    padLen = Math.max(0, padLen + diff);
    replacePacket(padLen);
    out = await doc.save({ useObjectStreams: false, addDefaultPage: false });
  }

  return out;
}
