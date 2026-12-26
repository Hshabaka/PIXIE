// PIXIE data: Dropbox app-folder store for the one-way mirror.
// Implements the provider contract over Dropbox API v2 with scoped
// app-folder access. Paths are known PIXIE paths only; this store
// never searches the account. Writes are conditional: create uses
// mode add, update uses mode update with the revision last read,
// and every write is read back and compared. Delete carries the
// parent revision so a changed mirror file is not removed blindly.
import { RevMismatch } from './provider-contract.mjs';

export class DropboxError extends Error {
  constructor(code, message, status = null) { super(message); this.code = code; this.status = status; }
}

const DROPBOX_FOLDERS = ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files'];
function dropboxPath(path) {
  // Same organized-folder allowlist as OneDrive: even if the
  // registered Dropbox app were ever full-access instead of
  // App-folder, the mirror can only address known PIXIE folders.
  if (typeof path !== 'string' || !path || path.startsWith('/')
    || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new DropboxError('bad-path', 'Invalid PIXIE path.');
  }
  const segments = path.split('/');
  if (!DROPBOX_FOLDERS.includes(segments[0])) {
    throw new DropboxError('bad-path', 'Invalid PIXIE path.');
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new DropboxError('bad-path', 'Invalid PIXIE path.');
    }
  }
  return `/${path}`;
}
function apiArg(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function createDropboxStore({
  auth,
  fetchFn = (...args) => globalThis.fetch(...args),
} = {}) {
  if (!auth?.getAccessToken) throw new Error('dropbox store requires auth');
  const stats = { rpcRequests: 0, contentReads: 0, writes: 0, removes: 0 };

  async function request(url, options = {}, retry = true) {
    const token = await auth.getAccessToken();
    const response = await fetchFn(url, {
      ...options,
      headers: { ...(options.headers ?? {}), Authorization: `Bearer ${token}` },
    });
    if (response.status === 401 && retry) {
      await auth.getAccessToken(true);
      return request(url, options, false);
    }
    return response;
  }
  async function rpc(path, body) {
    stats.rpcRequests += 1;
    const response = await request(`https://api.dropboxapi.com/2/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const summary = payload.error_summary ?? `http-${response.status}`;
      if (response.status === 409 && String(summary).includes('not_found')) return null;
      throw new DropboxError(String(summary).split('/')[0], `Dropbox ${path} failed: ${summary}`, response.status);
    }
    return payload;
  }
  async function metadata(path) {
    const result = await rpc('files/get_metadata', { path: dropboxPath(path), include_deleted: false });
    return result?.['.tag'] === 'file' ? result : null;
  }
  async function ensureLayout() {
    for (const folder of ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files']) {
      const result = await rpc('files/create_folder_v2', { path: `/${folder}`, autorename: false }).catch((error) => {
        if (String(error.message).includes('path/conflict')) return null;
        throw error;
      });
      void result;
    }
    return { folders: ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files'] };
  }
  async function listEntries(prefix) {
    const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    const entries = [];
    let page = await rpc('files/list_folder', {
      path: dropboxPath(clean), recursive: false, include_deleted: false, limit: 2000,
    });
    if (!page) return [];
    while (page) {
      for (const entry of page.entries ?? []) {
        if (entry['.tag'] !== 'file') continue;
        entries.push({
          path: `${clean}/${entry.name}`, rev: entry.rev ?? null, id: entry.id ?? null,
          ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
        });
      }
      if (!page.has_more) break;
      page = await rpc('files/list_folder/continue', { cursor: page.cursor });
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
  async function list(prefix) {
    return (await listEntries(prefix)).map((entry) => entry.path);
  }
  async function read(path) {
    const meta = await metadata(path);
    if (!meta) return null;
    stats.contentReads += 1;
    const response = await request('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: { 'Dropbox-API-Arg': apiArg({ path: dropboxPath(path) }) },
    });
    if (response.status === 409) return null;
    if (!response.ok) throw new DropboxError(`http-${response.status}`, `Dropbox download failed for ${path}.`, response.status);
    const text = await response.text();
    const after = await metadata(path);
    if (!after || after.rev !== meta.rev) {
      throw new DropboxError('read-unstable', `${path} changed while it was being read. Try again.`);
    }
    return { text, rev: meta.rev, id: meta.id ?? null };
  }
  async function stat(path) {
    const meta = await metadata(path);
    return meta ? { rev: meta.rev ?? null, id: meta.id ?? null } : null;
  }
  async function readContent(path, { knownRev = null } = {}) {
    // Dropbox has no content-by-revision endpoint; download and
    // prove the revision still equals the caller's fresh revision.
    const entry = await read(path);
    if (entry && knownRev && entry.rev !== knownRev) throw new RevMismatch(path);
    return entry;
  }
  async function write(path, text, expectedRev, _options = {}) {
    const existing = await metadata(path);
    if ((expectedRev ?? null) === null && existing) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!existing || existing.rev !== expectedRev)) throw new RevMismatch(path);
    stats.writes += 1;
    const response = await request('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': apiArg({
          path: dropboxPath(path),
          mode: expectedRev ? { '.tag': 'update', update: expectedRev } : 'add',
          autorename: false,
          mute: true,
          strict_conflict: true,
        }),
      },
      body: new TextEncoder().encode(text),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const summary = payload.error_summary ?? `http-${response.status}`;
      if (response.status === 409) throw new RevMismatch(path);
      throw new DropboxError(String(summary).split('/')[0], `Dropbox upload failed for ${path}: ${summary}`, response.status);
    }
    const saved = await read(path);
    if (!saved || saved.text !== text) {
      throw new DropboxError('write-unverified', `${path} was uploaded to Dropbox but reading it back did not match.`);
    }
    return { rev: saved.rev, id: payload.id ?? saved.id ?? null };
  }
  async function remove(path, expectedRev, { verify = true } = {}) {
    const existing = await metadata(path);
    if (!existing || existing.rev !== expectedRev) throw new RevMismatch(path);
    stats.removes += 1;
    await rpc('files/delete_v2', { path: dropboxPath(path), parent_rev: expectedRev });
    if (!verify) return { removed: true, verified: false };
    const after = await metadata(path);
    if (after) throw new DropboxError('delete-unverified', `${path} still exists in Dropbox after delete.`);
    return { removed: true, verified: true };
  }
  return { ensureLayout, read, readContent, stat, write, list, listEntries, remove, stats: () => ({ ...stats }) };
}
