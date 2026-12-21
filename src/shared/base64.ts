/**
 * Chunked, stack-safe base64 helpers for transferring binary files
 * over Chrome MV3 runtime messaging without hitting IPC size ceilings.
 */
export const CHUNK_BYTES = 1536 * 1024; // 1.5 MiB raw (~2 MiB base64)

const BINARY_STEP = 0x8000; // 32 KiB per String.fromCharCode call to avoid stack overflow

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BINARY_STEP) {
    const slice = bytes.subarray(i, Math.min(i + BINARY_STEP, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function splitIntoChunks(bytes: Uint8Array, chunkSize = CHUNK_BYTES): string[] {
  if (bytes.length === 0) return [''];
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(uint8ToBase64(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))));
  }
  return chunks;
}

export function concatChunks(chunks: string[]): Uint8Array {
  const parts = chunks.map(base64ToUint8);
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}
