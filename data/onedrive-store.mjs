// PIXIE data: OneDrive store over the provider contract.
// Everything lives inside the app folder (Files.ReadWrite.AppFolder)
// in organized folders. Items are addressed by verified item id
// after the app root is resolved; folders are created by parent id
// with conflictBehavior fail. Every small create (page, tag,
// presence, snapshot, operation, sequence) uses one create-only
// PUT; only large files keep a resumable upload session. Updates
// carry If-Match
// with the revision last read, and every write is verified before
// it is reported as saved: by the QuickXorHash (guaranteed for
// OneDrive home and work/school) or SHA-1 hash Graph returns in
// the write response; Microsoft documents sha256Hash as
// unsupported, so it is never relied on. Only when Graph returns
// no usable hash does a named read-back request verify the stored
// bytes. The preauthenticated
// upload URL is accepted only over HTTPS without credentials or a
// fragment, and no Authorization header is ever sent to it.
// Known app-folder IDs are cached on this device so normal sync
// does not rediscover the layout on every Pull; a stale cached ID
// is cleared and rediscovered once, inside the app folder only.
import { RevMismatch } from './provider-contract.mjs';

export const ONEDRIVE_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

const CHUNK_BYTES = 10 * 320 * 1024; // Graph requires 320 KiB multiples.
const SIMPLE_PUT_MAX_BYTES = 4 * 1024 * 1024; // Graph simple-upload ceiling guidance.
const SELECT = '$select=id,name,eTag,folder,file&$top=200';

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

function pathKind(path) {
  if (path === 'trash/sequence.json') return 'operation-sequence';
  const folder = String(path).split('/')[0];
  return {
    pages: 'page', devices: 'presence', trash: 'operation',
    backups: 'snapshot', records: 'record', tags: 'tag',
    media: 'media', 'cloud-files': 'cloud-file',
  }[folder] ?? 'file';
}

function splitPath(path) {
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

const LAYOUT_KEY = 'pixie.onedrive.layout.v1';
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

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function createOneDriveStore({
  graph,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  storage = defaultStorage(),
  now = () => Date.now(),
} = {}) {
  if (!graph?.request) throw new Error('onedrive store requires a graph client');
  let rootId = null;
  const folderIds = new Map(); // 'pages' or 'a/b' -> item id
  const childrenCache = new Map(); // folder id -> { items, fresh, at }
  const itemCache = new Map(); // path -> { id, parentId, rev, at }
  const uploadSessions = new Map(); // path -> resumable session state
  const stats = { childrenRequests: 0, contentReads: 0, writes: 0, removes: 0, layoutRecoveries: 0 };
  let layoutPromise = null;
  let layoutReady = false;
  let layoutFromCache = false;

  try {
    const saved = JSON.parse(storage?.getItem(LAYOUT_KEY) ?? 'null');
    if (saved?.version === ONEDRIVE_CACHE_CONTRACT.layoutVersion
        && Number.isFinite(saved.expiresAt) && saved.expiresAt > now()
        && typeof saved.rootId === 'string' && saved.rootId
        && saved.folders && typeof saved.folders === 'object') {
      rootId = saved.rootId;
      for (const folder of ONEDRIVE_FOLDERS) {
        if (typeof saved.folders[folder] === 'string') folderIds.set(folder, saved.folders[folder]);
      }
      layoutReady = folderIds.size === ONEDRIVE_FOLDERS.length;
      layoutFromCache = layoutReady;
    }
  } catch { /* rediscover inside the app folder */ }

  function saveLayout() {
    try {
      const savedAt = now();
      storage?.setItem(LAYOUT_KEY, JSON.stringify({
        version: ONEDRIVE_CACHE_CONTRACT.layoutVersion,
        savedAt,
        expiresAt: savedAt + ONEDRIVE_CACHE_CONTRACT.layoutTtlMs,
        rootId,
        folders: Object.fromEntries(folderIds),
      }));
    } catch { /* in-memory cache still applies */ }
  }
  function clearLayoutCache() {
    rootId = null;
    folderIds.clear();
    childrenCache.clear();
    itemCache.clear();
    // Resumable upload sessions are bearer-capability URLs bound
    // to the layout/account they were allocated under; a cache
    // clear (layout recovery, account change) must not let a
    // later write resume into the previous session.
    uploadSessions.clear();
    layoutReady = false;
    layoutFromCache = false;
    try { storage?.removeItem(LAYOUT_KEY); } catch { /* ignore */ }
  }

  function cacheItem(path, entry) {
    if (entry?.id) itemCache.set(path, { ...entry, at: now() });
  }
  function cachedItem(path) {
    const entry = itemCache.get(path);
    if (!entry) return null;
    if (now() - (entry.at ?? 0) > ONEDRIVE_CACHE_CONTRACT.itemTtlMs) {
      itemCache.delete(path);
      return null;
    }
    return entry;
  }

  // Peek only: a caller holding the exact reviewed revision can
  // address its conditional write directly when this session
  // already proved the item id. No request is made here.
  function knownItem(path, expectedRev) {
    const entry = cachedItem(path);
    return entry?.id && entry.rev === expectedRev
      ? { id: entry.id, rev: entry.rev } : null;
  }

  async function children(parentId, { fresh = false, reason = 'children-index' } = {}) {
    const cached = childrenCache.get(parentId);
    if (!fresh && cached
        && now() - cached.at <= ONEDRIVE_CACHE_CONTRACT.childrenTtlMs) {
      return cached.items;
    }
    stats.childrenRequests += 1;
    const items = [];
    let next = `/me/drive/items/${encodeURIComponent(parentId)}/children?${SELECT}`;
    while (next) {
      const page = await graph.request(next, { reason });
      items.push(...(page.value ?? []));
      next = page['@odata.nextLink'] ?? null;
    }
    childrenCache.set(parentId, { items, fresh: true, at: now() });
    const folder = [...folderIds.entries()].find(([, id]) => id === parentId)?.[0];
    if (folder) {
      for (const item of items) {
        if (!item.folder) cacheItem(`${folder}/${item.name}`, {
          id: item.id, parentId, rev: item.eTag ?? null,
        });
      }
    }
    return items;
  }
  function invalidateChildren(parentId) {
    if (parentId) childrenCache.delete(parentId);
  }

  async function appRoot() {
    if (rootId) return rootId;
    const root = await graph.request(`/me/drive/special/approot?${SELECT}`, { reason: 'layout-approot' });
    if (!root?.id) throw new OneDriveError('no-approot', 'Microsoft did not return the PIXIE app folder.');
    rootId = root.id;
    return rootId;
  }

  async function ensureFolder(segments) {
    let parentId = await appRoot();
    let prefix = '';
    for (const segment of segments) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      if (folderIds.has(prefix)) { parentId = folderIds.get(prefix); continue; }
      let existing = (await children(parentId, { reason: 'layout-index' })).find((item) => item.name === segment);
      if (existing && !existing.folder) {
        throw new OneDriveError('layout-conflict', `A file named "${segment}" blocks the PIXIE folder of the same name.`);
      }
      if (!existing) {
        try {
          existing = await graph.request(`/me/drive/items/${encodeURIComponent(parentId)}/children`, {
            method: 'POST', reason: 'layout-create-folder',
            body: { name: segment, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
          });
          invalidateChildren(parentId);
        } catch (error) {
          if (error.status !== 409) throw error;
          existing = (await children(parentId, { fresh: true, reason: 'layout-index' })).find((item) => item.name === segment && item.folder);
          if (!existing) throw error;
        }
      }
      folderIds.set(prefix, existing.id);
      saveLayout();
      parentId = existing.id;
    }
    return parentId;
  }

  async function ensureLayout() {
    if (layoutReady) return { folders: [...ONEDRIVE_FOLDERS], cached: true };
    layoutPromise ??= (async () => {
      await appRoot();
      // One scoped root listing seeds every known folder; missing
      // folders are then created in parallel by parent ID.
      if (folderIds.size < ONEDRIVE_FOLDERS.length) await children(rootId, { reason: 'layout-index' });
      await Promise.all(ONEDRIVE_FOLDERS.map((folder) => ensureFolder([folder])));
      layoutReady = true;
      saveLayout();
      return { folders: [...ONEDRIVE_FOLDERS], cached: false };
    })().finally(() => { layoutPromise = null; });
    return layoutPromise;
  }

  async function withLayoutRecovery(action) {
    try {
      return await action();
    } catch (error) {
      if (!layoutFromCache || error?.status !== 404) throw error;
      stats.layoutRecoveries += 1;
      clearLayoutCache();
      await ensureLayout();
      return action();
    }
  }

  async function resolveItem(path, reason = `${pathKind(path)}-resolve-index`) {
    const segments = splitPath(path);
    const parentId = segments.length > 1
      ? await ensureFolder(segments.slice(0, -1))
      : await appRoot();
    const name = segments.at(-1);
    let item = (await children(parentId, { reason })).find((entry) => entry.name === name) ?? null;
    if (!item && !childrenCache.get(parentId)?.fresh) {
      item = (await children(parentId, { fresh: true, reason })).find((entry) => entry.name === name) ?? null;
    }
    const listedAt = childrenCache.get(parentId)?.at ?? 0;
    return { item, parentId, name, listingAgeMs: now() - listedAt };
  }

  // A listing fetched moments ago (pages index before a changed
  // page fetch, trash index before the sequence read, device stat
  // before a presence refresh) already carries the exact item id
  // and revision, so the read is content-only: no duplicate
  // metadata request. A writer landing after the listing makes
  // the returned revision stale, never unsafe: the next index
  // differs and refetches, and any conditional write on the stale
  // revision fails If-Match and re-reviews/merges/conflicts.
  const FRESH_LISTING_MS = 15_000;
  async function readOnce(path, { reason = null } = {}) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { item, parentId, listingAgeMs } = await resolveItem(path);
      if (!item) return null;
      if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
      stats.contentReads += 1;
      if (listingAgeMs <= FRESH_LISTING_MS) {
        const kind = pathKind(path);
        const content = await graph.request(
          `/me/drive/items/${encodeURIComponent(item.id)}/content`,
          { raw: true, reason: reason ? `${reason}-content` : `${kind}-read-content` },
        );
        return { text: content.text, rev: item.eTag, id: item.id };
      }
      // Content and revision metadata in parallel: if a writer lands
      // between them the eTags disagree and we re-read; if it lands
      // after both, the conditional write on this rev fails safely
      // and Push reviews again. No silent overwrite either way.
      const kind = pathKind(path);
      const [content, after] = await Promise.all([
        graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/content`, {
          raw: true, reason: reason ? `${reason}-content` : `${kind}-read-content`,
        }),
        graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`, {
          reason: reason ? `${reason}-metadata` : `${kind}-read-metadata`,
        }),
      ]);
      if (after.eTag === item.eTag) return { text: content.text, rev: item.eTag, id: item.id };
      invalidateChildren(parentId);
      // Changed while reading: read once more so text and rev agree.
    }
    throw new OneDriveError('read-unstable', `${path} kept changing while it was being read. Try sync again.`);
  }
  async function read(path, options = {}) {
    return withLayoutRecovery(() => readOnce(path, options));
  }

  // Content-only read for a caller that already holds a fresh
  // revision from a stat (presence refresh): one request, no
  // duplicate metadata request. The returned rev is the listed
  // item revision; a writer landing after the stat changes the
  // next stat, so staleness is detected, never silently trusted
  // for a conditional write without re-review.
  async function readContentOnce(path, { reason = null, knownRev = null } = {}) {
    // Caller already holds a fresh revision (stat/listing/write
    // response) and the item id is cached from it: content-only
    // means no resolve listing either. A stale cached id falls
    // back once to the scoped resolve below.
    const cached = cachedItem(path);
    if (cached?.id && knownRev && cached.rev === knownRev) {
      try {
        stats.contentReads += 1;
        const content = await graph.request(
          `/me/drive/items/${encodeURIComponent(cached.id)}/content`,
          { raw: true, reason: reason ? `${reason}-content` : `${pathKind(path)}-read-content` },
        );
        return { text: content.text, rev: cached.rev, id: cached.id };
      } catch (error) {
        if (error?.status !== 404) throw error;
        itemCache.delete(path);
      }
    }
    const { item } = await resolveItem(path);
    if (!item) return null;
    if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
    stats.contentReads += 1;
    const content = await graph.request(
      `/me/drive/items/${encodeURIComponent(item.id)}/content`,
      { raw: true, reason: reason ? `${reason}-content` : `${pathKind(path)}-read-content` },
    );
    return { text: content.text, rev: item.eTag, id: item.id };
  }
  async function readContent(path, options = {}) {
    return withLayoutRecovery(() => readContentOnce(path, options));
  }

  async function statOnce(path, { reason = null } = {}) {
    // One scoped fresh listing of the known parent folder returns the
    // item revision without downloading content.
    const segments = splitPath(path);
    const parentId = segments.length > 1
      ? await ensureFolder(segments.slice(0, -1))
      : await appRoot();
    const item = (await children(parentId, {
      fresh: true,
      reason: reason ?? (segments[0] === 'devices' ? 'device-active-stat' : `${pathKind(path)}-stat`),
    })).find((entry) => entry.name === segments.at(-1)) ?? null;
    return item && !item.folder ? { rev: item.eTag ?? null, id: item.id } : null;
  }
  async function stat(path, options = {}) {
    return withLayoutRecovery(() => statOnce(path, options));
  }

  async function listEntries(prefix, { reason = null } = {}) {
    // Scoped index only: one known folder, names + revisions. This
    // is the normal-sync change check; it never searches the drive
    // or scans every app folder.
    const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (!clean) throw new OneDriveError('bad-path', 'list requires a folder prefix.');
    const folderId = await ensureFolder(splitPath(clean));
    return (await withLayoutRecovery(() => children(folderId, {
      fresh: true,
      reason: reason ?? (clean === 'pages' ? 'pages-index' : `${clean}-index`),
    })))
      .filter((item) => !item.folder)
      .map((item) => ({
        path: `${clean}/${item.name}`, rev: item.eTag ?? null, id: item.id ?? null,
        ...(Number.isFinite(item.size) ? { size: item.size } : {}),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  async function list(prefix) {
    return (await listEntries(prefix)).map((entry) => entry.path);
  }

  function checkedUploadUrl(uploadUrl) {
    let url;
    try { url = new URL(uploadUrl); } catch {
      throw new OneDriveError('bad-upload-url', 'Microsoft returned an unreadable upload address.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash
      || (url.port && url.port !== '443')) {
      throw new OneDriveError('bad-upload-url', 'Refused an unsafe upload address from Microsoft.');
    }
    return url.toString();
  }

  async function uploadStatus(uploadUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetchFn(uploadUrl, { method: 'GET', signal: controller.signal });
      if (response.status === 404) return { gone: true, offset: null };
      const payload = await response.json().catch(() => null);
      const ranges = payload?.nextExpectedRanges ?? [];
      if (!ranges.length) return { gone: false, offset: null, complete: true };
      const offset = Number(String(ranges[0]).split('-')[0]);
      return { gone: false, offset: Number.isFinite(offset) ? offset : null };
    } catch {
      return { gone: false, offset: null };
    } finally { clearTimeout(timer); }
  }
  async function uploadBytes(uploadUrl, bytes, {
    initialOffset = 0, onProgress = null, beforeFinalChunk = null,
  } = {}) {
    let offset = Math.min(Math.max(0, initialOffset), bytes.length);
    let failures = 0;
    let finalItem = null;
    let finalGuardDone = false;
    const progress = () => {
      try { onProgress?.({ uploaded: offset, total: bytes.length }); } catch { /* observer only */ }
    };
    progress();
    while (offset < bytes.length) {
      const end = Math.min(offset + CHUNK_BYTES, bytes.length);
      if (end === bytes.length && beforeFinalChunk && !finalGuardDone) {
        finalGuardDone = true;
        await beforeFinalChunk();
      }
      let response;
      try {
        // Chunk uploads are resumable by range, so a bounded
        // timeout plus the session-status resume below is safe;
        // a hung chunk can no longer stall sync unbounded.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30_000);
        try {
          response = await fetchFn(uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Length': String(end - offset),
              'Content-Range': `bytes ${offset}-${end - 1}/${bytes.length}`,
            },
            body: bytes.slice(offset, end),
            signal: controller.signal,
          });
        } finally { clearTimeout(timer); }
      } catch (error) {
        response = null;
        failures += 1;
        if (failures > 3) {
          throw new OneDriveError('upload-network', `Upload stopped: ${error.message}`);
        }
      }
      if (response?.status === 202) {
        const payload = await response.json().catch(() => null);
        const next = Number(String(payload?.nextExpectedRanges?.[0] ?? '').split('-')[0]);
        offset = Number.isFinite(next) && next > offset ? next : end;
        failures = 0;
        progress();
        continue;
      }
      if (response && (response.status === 200 || response.status === 201)) {
        finalItem = await response.json().catch(() => null);
        offset = end;
        progress();
        continue;
      }
      if (response) failures += 1;
      if (failures > 3) {
        throw new OneDriveError('upload-failed', `Upload failed with HTTP ${response?.status ?? 'network error'}.`);
      }
      const retryAfter = Number(response?.headers?.get?.('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 30_000) : 1000 * failures);
      // Ask the session which ranges it already holds, then resume.
      // A lost final-chunk response can mean the item already
      // landed: session gone/complete returns null and the caller
      // verifies exact stored bytes by read-back before success.
      const status = await uploadStatus(uploadUrl);
      if (status.complete || (status.gone && end === bytes.length)) {
        offset = bytes.length;
        progress();
        break;
      }
      if (status.gone) {
        throw new OneDriveError('upload-session-gone', 'Upload session expired before completion; retry creates a new session.');
      }
      if (Number.isFinite(status.offset) && status.offset >= 0
          && status.offset < bytes.length) {
        offset = status.offset;
        progress();
      }
    }
    return finalItem;
  }
  async function bytesDigest(bytes) {
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
      return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    return `quickxor:${quickXorHash(bytes)}`;
  }


  async function verifiedByHash(uploaded, bytes) {
    const hashes = uploaded?.file?.hashes ?? {};
    // QuickXorHash is the only hash Microsoft guarantees for both
    // OneDrive home and work/school. sha256Hash is documented as
    // unsupported and must not be the verification plan (the old
    // code waited for it, so every live write paid a read-back).
    if (hashes.quickXorHash) {
      if (quickXorHash(bytes) !== hashes.quickXorHash) {
        throw new OneDriveError('write-unverified', 'Uploaded bytes do not match the QuickXorHash Microsoft returned. Not reported as synced.');
      }
      return 'quickxorhash';
    }
    if (hashes.sha1Hash && globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', bytes));
      const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      let binary = '';
      for (const byte of digest) binary += String.fromCharCode(byte);
      if (hex !== String(hashes.sha1Hash).toLowerCase() && btoa(binary) !== hashes.sha1Hash) {
        throw new OneDriveError('write-unverified', 'Uploaded bytes do not match the SHA-1 hash Microsoft returned. Not reported as synced.');
      }
      return 'sha1hash';
    }
    return null;
  }

  async function verifiedWrite(uploaded, bytes, text, path, parentId, readbackReason) {
    const verification = uploaded?.id && uploaded?.eTag
      ? await verifiedByHash(uploaded, bytes) : null;
    if (verification) {
      cacheItem(path, { id: uploaded.id, parentId, rev: uploaded.eTag });
      return { rev: uploaded.eTag, id: uploaded.id, verification };
    }
    if (uploaded?.id && uploaded?.eTag) {
      // Named fallback invariant: stored-byte verification when
      // Graph returns no usable hash. This extra request is paid
      // only in that case, never on the normal warm path.
      stats.contentReads += 1;
      const content = await graph.request(
        `/me/drive/items/${encodeURIComponent(uploaded.id)}/content`,
        { raw: true, reason: readbackReason },
      );
      if (content.text !== text) {
        throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
      }
      cacheItem(path, { id: uploaded.id, parentId, rev: uploaded.eTag });
      return { rev: uploaded.eTag, id: uploaded.id, verification: 'read-back-hash-absent' };
    }
    const saved = await readOnce(path);
    if (!saved || saved.text !== text) {
      throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
    }
    return { rev: saved.rev, id: saved.id ?? null, verification: 'read-back' };
  }

  async function conditionalPut(itemId, expectedRev, bytes, reason) {
    return graph.request(`/me/drive/items/${encodeURIComponent(itemId)}/content`, {
      method: 'PUT', reason,
      headers: { 'If-Match': expectedRev, 'Content-Type': 'text/plain; charset=utf-8' },
      body: bytes,
    });
  }

  // Small creates are one PUT with conflictBehavior=fail: the
  // create-only guard is identical to an upload session's, without
  // the session POST plus direct-upload round trip. Ambiguous
  // responses reconcile by exact bytes below; different existing
  // bytes are never overwritten. Large files keep upload sessions.

  async function reconcileCreateOnly(path, text, parentId, name, reason) {
    invalidateChildren(parentId);
    const { item } = await resolveItem(path, `${reason}-reconcile-index`);
    if (!item) return null;
    if (item.folder) throw new RevMismatch(path);
    stats.contentReads += 1;
    const content = await graph.request(
      `/me/drive/items/${encodeURIComponent(item.id)}/content`,
      { raw: true, reason: `${reason}-reconcile-content` },
    );
    if (content.text !== text) throw new RevMismatch(path);
    cacheItem(path, { id: item.id, parentId, rev: item.eTag });
    return { rev: item.eTag, id: item.id, verification: 'reconcile-identical' };
  }

  async function createSmallPut(path, text, bytes, parentId, name, reason) {
    let uploaded;
    try {
      uploaded = await graph.request(
        `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`,
        {
          method: 'PUT', reason,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body: bytes,
        },
      );
    } catch (error) {
      // 409 is the create-only collision. A network/timeout/5xx
      // response may also have landed. Reconcile by exact bytes:
      // identical content is adopted (lost response / replay),
      // different content is a revision mismatch for the caller
      // to reallocate around, and absence rethrows the original
      // failure so the pending operation retries later. Existing
      // bytes are never overwritten.
      const ambiguous = error.status === 409 || error.status === 0
        || [408, 429, 500, 502, 503, 504].includes(error.status);
      if (!ambiguous) throw error;
      const adopted = await reconcileCreateOnly(path, text, parentId, name, reason);
      if (adopted) { stats.writes += 1; return adopted; }
      if (error.status === 409) throw new RevMismatch(path);
      throw error;
    }
    stats.writes += 1;
    invalidateChildren(parentId);
    return verifiedWrite(
      uploaded, bytes, text, path, parentId,
      `${reason}-readback-hash-absent`,
    );
  }

  async function writeOnce(path, text, expectedRev, options = {}) {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length === 0) {
      throw new OneDriveError('empty-file', 'PIXIE never writes an empty file; refusing to upload zero bytes.');
    }
    const segments = splitPath(path);
    const kind = pathKind(path);
    const reason = options.reason ?? `${kind}-write-put`;

    // Warm sequence allocation: the persisted item id + revision
    // address the conditional PUT directly, with no resolve
    // listing. A stale id/revision (404/412) falls back once to
    // the scoped trash index; the retry proceeds only if the
    // resolved revision is still the exact expected revision.
    if (path === 'trash/sequence.json' && expectedRev && options.knownItemId
        && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
      const parentId = await ensureFolder(['trash']);
      let uploaded;
      try {
        uploaded = await conditionalPut(options.knownItemId, expectedRev, bytes, reason);
      } catch (error) {
        if (![404, 412].includes(error.status)) throw error;
        itemCache.delete(path);
        invalidateChildren(parentId);
        const resolved = await resolveItem(path, 'operation-resolve-index');
        if (!resolved.item || resolved.item.folder || resolved.item.eTag !== expectedRev) {
          throw new RevMismatch(path);
        }
        try {
          uploaded = await conditionalPut(resolved.item.id, expectedRev, bytes, reason);
        } catch (retryError) {
          if ([404, 409, 412].includes(retryError.status)) throw new RevMismatch(path);
          throw retryError;
        }
      }
      stats.writes += 1;
      invalidateChildren(parentId);
      return verifiedWrite(
        uploaded, bytes, text, path, parentId,
        `${reason}-readback-hash-absent`,
      );
    }

    if (expectedRev === null && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
      const parentId = segments.length > 1
        ? await ensureFolder(segments.slice(0, -1)) : await appRoot();
      return createSmallPut(path, text, bytes, parentId, segments.at(-1), reason);
    }

    // A known item id+revision from a recent scoped listing needs
    // no resolve listing before a conditional write; If-Match on
    // that exact revision is the guard, and a mismatch re-reviews.
    const knownItem = expectedRev
      ? (options.knownItemId
        ? { id: options.knownItemId, rev: expectedRev, parentId: null }
        : cachedItem(path))
      : null;
    // Other create-only writes need no resolve listing: the upload
    // session's conflictBehavior=fail is the existence guard, and
    // a 409 becomes RevMismatch.
    const { item, parentId, name } = expectedRev === null
      ? {
        item: null,
        parentId: segments.length > 1
          ? await ensureFolder(segments.slice(0, -1))
          : await appRoot(),
        name: segments.at(-1),
      }
      : knownItem?.rev === expectedRev
        ? {
          item: { id: knownItem.id, eTag: knownItem.rev },
          parentId: knownItem.parentId ?? folderIds.get(segments.slice(0, -1).join('/')) ?? null,
          name: segments.at(-1),
        }
        : await resolveItem(path);
    if ((expectedRev ?? null) === null && item) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!item || item.eTag !== expectedRev)) throw new RevMismatch(path);

    // Fast path for a small edit to an existing file: one conditional
    // PUT content (If-Match on the reviewed revision) instead of
    // createUploadSession + upload PUT. Hash verification is
    // unchanged. Other creates keep the fail-if-exists upload
    // session, and large files keep chunked resumable upload.
    if (item && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
      let uploaded;
      try {
        uploaded = await conditionalPut(item.id, expectedRev, bytes, reason);
      } catch (error) {
        // A reviewed item id can go stale if the file was replaced.
        // Resolve once only on 404 and retry only if the scoped
        // listing still proves the exact reviewed revision; the
        // conditional PUT remains the guard. 412/409 mean the
        // revision moved and Push must re-review, never overwrite.
        if (error.status === 404 && options.knownItemId) {
          itemCache.delete(path);
          const resolved = await resolveItem(path);
          if (!resolved.item || resolved.item.folder || resolved.item.eTag !== expectedRev) {
            throw new RevMismatch(path);
          }
          try {
            uploaded = await conditionalPut(resolved.item.id, expectedRev, bytes, reason);
          } catch (retryError) {
            if ([404, 409, 412].includes(retryError.status)) throw new RevMismatch(path);
            throw retryError;
          }
        } else if ([404, 409, 412].includes(error.status)) {
          throw new RevMismatch(path);
        } else throw error;
      }
      stats.writes += 1;
      invalidateChildren(parentId);
      return verifiedWrite(
        uploaded, bytes, text, path, parentId,
        `${kind}-write-readback-hash-absent`,
      );
    }

    // Large upload: reuse an in-process resumable session only for
    // the exact same path, byte digest/length, and expected
    // revision. The preauthenticated URL is never persisted (it is
    // a bearer capability); after an app restart a fresh session is
    // created and conditional/revision guards still apply.
    const digest = await bytesDigest(bytes);
    let resumable = uploadSessions.get(path);
    let initialOffset = 0;
    if (resumable && (resumable.digest !== digest
        || resumable.length !== bytes.length
        || resumable.expectedRev !== (expectedRev ?? null)
        || resumable.expiresAt <= now())) {
      uploadSessions.delete(path);
      resumable = null;
    }
    if (resumable) {
      const status = await uploadStatus(resumable.uploadUrl);
      if (status.gone || status.complete || !Number.isFinite(status.offset)) {
        uploadSessions.delete(path);
        resumable = null;
      } else {
        initialOffset = status.offset;
      }
    }
    if (!resumable) {
      let session;
      try {
        session = item
          ? await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/createUploadSession`, {
              method: 'POST', reason: `${kind}-upload-session`,
              headers: { 'If-Match': expectedRev },
              body: { item: { '@microsoft.graph.conflictBehavior': 'replace' } },
            })
          : await graph.request(
              `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/createUploadSession`,
              {
                method: 'POST', reason: `${kind}-upload-session`,
                body: { item: { '@microsoft.graph.conflictBehavior': 'fail', name } },
              },
            );
      } catch (error) {
        if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
        throw error;
      }
      if (!session?.uploadUrl) throw new OneDriveError('no-upload-session', 'Microsoft did not return an upload session.');
      resumable = {
        uploadUrl: checkedUploadUrl(session.uploadUrl),
        digest,
        length: bytes.length,
        expectedRev: expectedRev ?? null,
        expiresAt: now() + ONEDRIVE_CACHE_CONTRACT.uploadSessionTtlMs,
      };
      uploadSessions.set(path, resumable);
    }
    stats.writes += 1;
    let uploaded;
    try {
      uploaded = await uploadBytes(resumable.uploadUrl, bytes, {
        initialOffset,
        onProgress: options.onUploadProgress ?? null,
        // Graph upload sessions carry If-Match only at creation.
        // Re-check the reviewed revision immediately before the
        // final chunk so a concurrent writer during a long upload
        // is detected and the session aborted instead of silently
        // replaced. A writer in the final-chunk instant remains a
        // provider limitation, recorded in the plan.
        beforeFinalChunk: item ? async () => {
          const current = await graph.request(
            `/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`,
            { reason: `${kind}-upload-final-guard` },
          ).catch((error) => {
            if (error.status === 404) throw new RevMismatch(path);
            throw error;
          });
          if (current.eTag !== expectedRev) {
            await fetchFn(resumable.uploadUrl, { method: 'DELETE' }).catch(() => null);
            uploadSessions.delete(path);
            throw new RevMismatch(path);
          }
        } : null,
      });
    } catch (error) {
      if (error.code === 'rev-mismatch' || error.code === 'upload-session-gone') {
        uploadSessions.delete(path);
      }
      throw error;
    }
    uploadSessions.delete(path);
    invalidateChildren(parentId);
    return verifiedWrite(
      uploaded, bytes, text, path, parentId,
      `${kind}-write-readback-hash-absent`,
    );
  }
  async function write(path, text, expectedRev, options = {}) {
    return withLayoutRecovery(() => writeOnce(path, text, expectedRev, options));
  }

  async function removeOnce(path, expectedRev, { verify = true, knownItemId = null } = {}) {
    const knownItem = expectedRev
      ? (knownItemId
        ? { id: knownItemId, rev: expectedRev, parentId: null }
        : cachedItem(path))
      : null;
    const { item, parentId } = knownItem?.rev === expectedRev
      ? { item: { id: knownItem.id, eTag: knownItem.rev }, parentId: knownItem.parentId }
      : await resolveItem(path);
    if (!item || item.folder || item.eTag !== expectedRev) throw new RevMismatch(path);
    try {
      await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}`, {
        method: 'DELETE', reason: `${pathKind(path)}-delete`,
        headers: { 'If-Match': expectedRev },
      });
    } catch (error) {
      if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
      throw error;
    }
    stats.removes += 1;
    itemCache.delete(path);
    invalidateChildren(parentId);
    if (!verify) return { removed: true, verified: false };
    try {
      await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`, { reason: `${pathKind(path)}-delete-verify` });
      throw new OneDriveError('delete-unverified', `${path} still exists after delete. Not reported as cleaned.`);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    return { removed: true, verified: true };
  }
  async function remove(path, expectedRev, options = {}) {
    return withLayoutRecovery(() => removeOnce(path, expectedRev, options));
  }

  return {
    ensureLayout, read, readContent, stat, write, list, listEntries, remove, knownItem,
    clearCachedLayout: clearLayoutCache,
    stats: () => ({ ...stats, graph: graph.stats?.() ?? null }),
  };
}
