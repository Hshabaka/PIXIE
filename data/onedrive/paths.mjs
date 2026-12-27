// PIXIE data/onedrive/paths: organized app-folder names, path
// validation/restriction, QuickXorHash, cache contract, and the
// OneDrive error type. Pure helpers; onedrive-store.mjs re-exports
// the public API so callers are unchanged.

export const ONEDRIVE_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

export const CHUNK_BYTES = 10 * 320 * 1024; // Graph requires 320 KiB multiples.
export const SIMPLE_PUT_MAX_BYTES = 4 * 1024 * 1024; // Graph simple-upload ceiling guidance.
export const SELECT = '$select=id,name,eTag,folder,file&$top=200';

export class OneDriveError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Microsoft QuickXorHash: 160-bit circular-shift XOR, shift 11
// bits per byte, file length XORed little-endian into the last
// 8 bytes. Returned base64, matching Graph quickXorHash.
export function quickXorHash(bytes) {
  const data = new Uint8Array(11 * 160);
  for (let i = 0; i < bytes.length; i += 1) data[i % data.length] ^= bytes[i];
  const hash = new Uint8Array(21);
  for (let i = 0; i < data.length; i += 1) {
    const shift = (i * 11) % 160;
    const shifted = data[i] << (shift % 8);
    hash[Math.floor(shift / 8)] ^= shifted & 0xff;
    hash[Math.floor(shift / 8) + 1] ^= (shifted >> 8) & 0xff;
  }
  hash[0] ^= hash[20];
  let length = BigInt(bytes.length);
  for (let i = 0; i < 8; i += 1) {
    hash[12 + i] ^= Number(length & 0xffn);
    length >>= 8n;
  }
  let binary = '';
  for (const byte of hash.subarray(0, 20)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function pathKind(path) {
  if (path === 'trash/sequence.json') return 'operation-sequence';
  const folder = String(path).split('/')[0];
  return {
    pages: 'page', devices: 'presence', trash: 'operation',
    backups: 'snapshot', records: 'record', tags: 'tag',
    media: 'media', 'cloud-files': 'cloud-file',
  }[folder] ?? 'file';
}

export function splitPath(path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\')) {
    throw new OneDriveError('bad-path', `Invalid PIXIE path: ${path}`);
  }
  const segments = path.split('/');
  if (!ONEDRIVE_FOLDERS.includes(segments[0])) {
    throw new OneDriveError('bad-path', `Path outside organized PIXIE folders: ${path}`);
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || /[\u0000-\u001f\u007f]/.test(segment)) {
      throw new OneDriveError('bad-path', `Invalid PIXIE path: ${path}`);
    }
  }
  return segments;
}

export const LAYOUT_KEY = 'pixie.onedrive.layout.v1';
// Cache contracts (machine-readable copy in docs/contracts.json):
// persisted layout IDs are versioned and expire; in-memory folder
// listings and item IDs expire quickly. Expiry only costs a scoped
// rediscovery/listing inside the app folder; conditional writes
// still guard every mutation if a cache is used before expiry.
export const ONEDRIVE_CACHE_CONTRACT = Object.freeze({
  layoutVersion: 2,
  layoutTtlMs: 30 * 24 * 60 * 60 * 1000,
  childrenTtlMs: 15_000,
  itemTtlMs: 60_000,
  uploadSessionTtlMs: 60 * 60 * 1000,
});

export function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
