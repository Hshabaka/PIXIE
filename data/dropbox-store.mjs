// PIXIE data: Dropbox app-folder store for the one-way mirror.
// Implements the provider contract over Dropbox API v2 with scoped
// app-folder access. App-folder paths are chrooted: the root list
// path is "" and file paths are "/<folder>/<file>" relative to the
// app folder, never "/Apps/<name>/...". Paths are known PIXIE
// paths only; this store never searches the account.
//
// Dropbox namespace locks make parallel state-modifying calls fail
// with 429 too_many_write_operations, so every create-folder,
// upload, and delete through this store is serialized on one queue
// (reads stay parallel). Conditional writes: create uses mode add,
// update uses mode update with the revision last read, both with
// strict_conflict, and every write is read back and compared. A
// 429/503 write is retried bounded times; before a retry the
// target is re-read, so an attempt that actually committed (or a
// concurrent mirror that wrote identical bytes) is adopted
// idempotently instead of conflicting. Delete carries parent_rev.
//
// Error bodies are parsed as Dropbox really sends them: 409 JSON
// {error_summary,error,user_message}, 400 plaintext, 429 JSON or
// plaintext. The surfaced reason is never blank: summary, error
// tag hierarchy, user message, plaintext, then HTTP status, with
// the X-Dropbox-Request-Id when present.
import { RevMismatch } from './provider-contract.mjs';

export class DropboxError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.code = code || 'dropbox-error';
    this.status = status;
    // A timeout may succeed on a later whole-mirror retry; the
    // conditional write/delete guards make that retry safe.
    this.retryable = code === 'timeout';
  }
}

// Every Dropbox request (token wait, fetch, and body read) is
// bounded: a hung connection must fail visibly instead of
// wedging the serialized write queue and the mirror behind it.
// Thirty seconds matches the OneDrive chunk-upload bound and
// leaves room for single-shot snapshot uploads.
export const DROPBOX_TIMEOUT_MS = 30_000;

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
  // Dropbox-API-Arg must be ASCII JSON on one line; escape every
  // non-ASCII code unit as \uXXXX exactly as Dropbox documents.
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
function tagHierarchy(error) {
  const tags = [];
  let node = error;
  while (node && typeof node === 'object') {
    if (typeof node['.tag'] === 'string' && node['.tag']) tags.push(node['.tag']);
    node = node.reason ?? node.conflict ?? node.path_lookup ?? null;
  }
  return tags.join('/');
}
async function parseError(response) {
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = JSON.parse(text); } catch { payload = null; }
  const summary = typeof payload?.error_summary === 'string'
    ? payload.error_summary.replace(/\.+$/, '').trim() : '';
  const hierarchy = tagHierarchy(payload?.error);
  const userMessage = typeof payload?.user_message?.text === 'string'
    ? payload.user_message.text.trim() : '';
  const plain = payload ? '' : text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const reason = summary || hierarchy || userMessage || plain.slice(0, 300)
    || `http-${response.status}`;
  const requestId = response.headers?.get?.('x-dropbox-request-id');
  return {
    reason,
    code: reason.split('/')[0] || `http-${response.status}`,
    detail: `${reason} (HTTP ${response.status}${requestId ? `, request ${requestId}` : ''})`,
    retryAfter: Number(response.headers?.get?.('retry-after')),
  };
}

export function createDropboxStore({
  auth,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = DROPBOX_TIMEOUT_MS,
} = {}) {
  if (!auth?.getAccessToken) throw new Error('dropbox store requires auth');
  const stats = { rpcRequests: 0, contentReads: 0, writes: 0, removes: 0, retries: 0 };

  // One queue for every state-modifying call: Dropbox takes a
  // namespace lock per write and parallel writers contend into
  // 429 too_many_write_operations. Reads never queue behind it.
  let writeQueue = Promise.resolve();
  function serializeWrite(fn) {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.catch(() => {});
    return run;
  }

  // One bounded attempt: the timer covers token acquisition, the
  // fetch, and consume() reading the body, so a stall at any
  // stage aborts instead of hanging the mirror. consume runs
  // inside the bound and its DropboxError/RevMismatch pass
  // through untouched; only an abort becomes a timeout error.
  async function request(url, options = {}, retryAuth = true, consume = (response) => response) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const aborted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => {
        const error = new Error('dropbox timeout');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    });
    try {
      const token = await Promise.race([auth.getAccessToken(), aborted]);
      const response = await Promise.race([fetchFn(url, {
        ...options,
        headers: { ...(options.headers ?? {}), Authorization: `Bearer ${token}` },
        signal: controller.signal,
      }), aborted]);
      if (response.status === 401 && retryAuth) {
        // Drain before retrying so the connection can be reused; a
        // missing-scope 401 refreshes into the same refusal and is
        // then surfaced with its real reason below. The rejected
        // token is named so a renewal another tab already landed
        // is reused instead of redeeming the refresh token again.
        await Promise.race([response.text().catch(() => ''), aborted]);
        await Promise.race([auth.getAccessToken(true, token), aborted]);
        clearTimeout(timer);
        return request(url, options, false, consume);
      }
      return await Promise.race([consume(response), aborted]);
    } catch (error) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        throw new DropboxError('timeout',
          `Dropbox did not answer within ${timeoutMs} ms.`, 0);
      }
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function rpc(path, body) {
    stats.rpcRequests += 1;
    return request(`https://api.dropboxapi.com/2/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, true, async (response) => {
      if (!response.ok) {
        const parsed = await parseError(response);
        if (response.status === 409 && parsed.reason.startsWith('path/not_found')) return null;
        if (response.status === 409 && parsed.reason.startsWith('path_lookup/not_found')) return null;
        const error = new DropboxError(parsed.code,
          `Dropbox ${path} failed: ${parsed.detail}`, response.status);
        error.reason = parsed.reason;
        error.retryAfter = parsed.retryAfter;
        throw error;
      }
      return response.json().catch(() => ({}));
    });
  }
  // Bounded retry for the two transient write refusals Dropbox
  // documents: 429 (too_many_requests / too_many_write_operations,
  // Retry-After may be 0 meaning retry now) and 503. Conditional
  // semantics make the retry safe; callers reconcile committed
  // attempts before re-issuing.
  async function withWriteRetry(fn, reconcile = null) {
    let delay = 250;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        const transient = error?.status === 429 || error?.status === 503;
        if (!transient || attempt >= 4) throw error;
        stats.retries += 1;
        const wait = Number.isFinite(error.retryAfter) && error.retryAfter > 0
          ? Math.min(error.retryAfter * 1000, 30_000) : delay;
        await sleep(wait);
        delay = Math.min(delay * 2, 4000);
        if (reconcile) {
          const adopted = await reconcile();
          if (adopted) return adopted;
        }
      }
    }
  }
  async function metadata(path) {
    const result = await rpc('files/get_metadata', { path: dropboxPath(path), include_deleted: false });
    return result?.['.tag'] === 'file' ? result : null;
  }
  async function folderExists(folder) {
    const result = await rpc('files/get_metadata', { path: `/${folder}`, include_deleted: false });
    return result?.['.tag'] === 'folder';
  }
  async function createFolderUnlocked(folder) {
    return withWriteRetry(async () => {
      try {
        await rpc('files/create_folder_v2', { path: `/${folder}`, autorename: false });
      } catch (error) {
        // Already there is success only when it is really a folder;
        // a file squatting on the folder name is an explicit error.
        if (String(error.reason ?? '').startsWith('path/conflict') && await folderExists(folder)) return;
        throw error;
      }
    });
  }
  async function createFolder(folder) {
    return serializeWrite(() => createFolderUnlocked(folder));
  }
  async function ensureLayout() {
    // One root listing (app-folder root is "") and create only the
    // missing folders: warm mirrors pay one read, not eight writes.
    const page = await rpc('files/list_folder', {
      path: '', recursive: false, include_deleted: false, limit: 2000,
    });
    const present = new Set((page?.entries ?? [])
      .filter((entry) => entry['.tag'] === 'folder')
      .map((entry) => entry.name));
    for (const folder of DROPBOX_FOLDERS) {
      if (!present.has(folder)) await createFolder(folder);
    }
    return { folders: [...DROPBOX_FOLDERS] };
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
  // One recursive app-folder listing for the mirror, filtered to
  // the known folders, instead of one listing per folder.
  async function listMirrorEntries(folders) {
    const allowed = new Set(folders);
    const entries = [];
    let page = await rpc('files/list_folder', {
      path: '', recursive: true, include_deleted: false, limit: 2000,
    });
    while (page) {
      for (const entry of page.entries ?? []) {
        if (entry['.tag'] !== 'file') continue;
        const path = String(entry.path_display ?? '').replace(/^\//, '');
        const parts = path.split('/');
        if (parts.length !== 2 || !allowed.has(parts[0])) continue;
        entries.push({
          path, rev: entry.rev ?? null, id: entry.id ?? null,
          ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
        });
      }
      if (!page.has_more) break;
      page = await rpc('files/list_folder/continue', { cursor: page.cursor });
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
  async function read(path) {
    const meta = await metadata(path);
    if (!meta) return null;
    stats.contentReads += 1;
    const text = await request('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: { 'Dropbox-API-Arg': apiArg({ path: dropboxPath(path) }) },
    }, true, async (response) => {
      if (response.status === 409) {
        const parsed = await parseError(response);
        if (parsed.reason.startsWith('path/not_found')) return null;
        throw new DropboxError(parsed.code,
          `Dropbox download failed for ${path}: ${parsed.detail}`, response.status);
      }
      if (!response.ok) {
        const parsed = await parseError(response);
        throw new DropboxError(parsed.code,
          `Dropbox download failed for ${path}: ${parsed.detail}`, response.status);
      }
      return response.text();
    });
    if (text === null) return null;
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
  async function uploadOnce(path, text, expectedRev) {
    stats.writes += 1;
    return request('https://content.dropboxapi.com/2/files/upload', {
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
    }, true, async (response) => {
      if (!response.ok) {
        const parsed = await parseError(response);
        // Only a real path conflict is a revision mismatch; a missing
        // parent, quota, scope, or lock refusal keeps its own reason.
        if (response.status === 409 && parsed.reason.startsWith('path/conflict')) {
          throw new RevMismatch(path);
        }
        const error = new DropboxError(parsed.code,
          `Dropbox upload failed for ${path}: ${parsed.detail}`, response.status);
        error.reason = parsed.reason;
        error.retryAfter = parsed.retryAfter;
        throw error;
      }
      return response.json().catch(() => ({}));
    });
  }
  async function write(path, text, expectedRev, _options = {}) {
    const existing = await metadata(path);
    if ((expectedRev ?? null) === null && existing) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!existing || existing.rev !== expectedRev)) throw new RevMismatch(path);
    const payload = await serializeWrite(() => withWriteRetry(
      async () => {
        try {
          return await uploadOnce(path, text, expectedRev);
        } catch (error) {
          // Parent folder deleted (or never created) between layout
          // and upload: create it once and retry the same
          // conditional upload instead of failing the mirror.
          if (error?.status === 409 && String(error.reason ?? '').startsWith('path/not_found')) {
            await createFolderUnlocked(path.split('/')[0]);
            return uploadOnce(path, text, expectedRev);
          }
          throw error;
        }
      },
      async () => {
        // A 429/503 attempt may still have committed, and a
        // concurrent mirror may have written the same bytes:
        // adopt identical content instead of conflicting.
        const current = await read(path).catch(() => null);
        return current?.text === text ? { id: current.id } : null;
      },
    ));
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
    await serializeWrite(() => withWriteRetry(async () => {
      try {
        await rpc('files/delete_v2', { path: dropboxPath(path), parent_rev: expectedRev });
      } catch (error) {
        if (String(error.reason ?? '').startsWith('path_lookup/conflict')) throw new RevMismatch(path);
        throw error;
      }
    }, async () => {
      // Committed-then-refused delete: absence is the goal state.
      return (await metadata(path).catch(() => null)) ? null : { removed: true };
    }));
    if (!verify) return { removed: true, verified: false };
    const after = await metadata(path);
    if (after) throw new DropboxError('delete-unverified', `${path} still exists in Dropbox after delete.`);
    return { removed: true, verified: true };
  }
  return { ensureLayout, read, readContent, stat, write, list, listEntries, listMirrorEntries, remove, stats: () => ({ ...stats }) };
}
