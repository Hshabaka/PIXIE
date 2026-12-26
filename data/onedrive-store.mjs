// PIXIE data: OneDrive store over the provider contract.
// Everything lives inside the app folder (Files.ReadWrite.AppFolder)
// in organized folders. Items are addressed by verified item id
// after the app root is resolved; folders are created by parent id
// with conflictBehavior fail. Writes go through an upload session:
// create-only uses conflictBehavior fail, updates carry If-Match
// with the revision last read, and every write is verified before
// it is reported as saved: by the SHA-256 hash Graph returns in
// the write response when present, otherwise by read-back compare. The preauthenticated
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

function splitPath(path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || path.includes('\\')) {
    throw new OneDriveError('bad-path', `Invalid PIXIE path: ${path}`);
  }
  const segments = path.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || /[\u0000-\u001f\u007f]/.test(segment)) {
      throw new OneDriveError('bad-path', `Invalid PIXIE path: ${path}`);
    }
  }
  return segments;
}

const LAYOUT_KEY = 'pixie.onedrive.layout.v1';

function defaultStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function createOneDriveStore({
  graph,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  storage = defaultStorage(),
} = {}) {
  if (!graph?.request) throw new Error('onedrive store requires a graph client');
  let rootId = null;
  const folderIds = new Map(); // 'pages' or 'a/b' -> item id
  const childrenCache = new Map(); // folder id -> { items, fresh }
  const stats = { childrenRequests: 0, contentReads: 0, writes: 0, removes: 0, layoutRecoveries: 0 };
  let layoutPromise = null;
  let layoutReady = false;
  let layoutFromCache = false;

  try {
    const saved = JSON.parse(storage?.getItem(LAYOUT_KEY) ?? 'null');
    if (saved?.rootId && saved.folders && typeof saved.folders === 'object') {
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
      storage?.setItem(LAYOUT_KEY, JSON.stringify({
        rootId,
        folders: Object.fromEntries(folderIds),
      }));
    } catch { /* in-memory cache still applies */ }
  }
  function clearLayoutCache() {
    rootId = null;
    folderIds.clear();
    childrenCache.clear();
    layoutReady = false;
    layoutFromCache = false;
    try { storage?.removeItem(LAYOUT_KEY); } catch { /* ignore */ }
  }

  async function children(parentId, { fresh = false } = {}) {
    const cached = childrenCache.get(parentId);
    if (!fresh && cached) return cached.items;
    stats.childrenRequests += 1;
    const items = [];
    let next = `/me/drive/items/${encodeURIComponent(parentId)}/children?${SELECT}`;
    while (next) {
      const page = await graph.request(next);
      items.push(...(page.value ?? []));
      next = page['@odata.nextLink'] ?? null;
    }
    childrenCache.set(parentId, { items, fresh: true });
    return items;
  }
  function invalidateChildren(parentId) {
    if (parentId) childrenCache.delete(parentId);
  }

  async function appRoot() {
    if (rootId) return rootId;
    const root = await graph.request(`/me/drive/special/approot?${SELECT}`);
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
      let existing = (await children(parentId)).find((item) => item.name === segment);
      if (existing && !existing.folder) {
        throw new OneDriveError('layout-conflict', `A file named "${segment}" blocks the PIXIE folder of the same name.`);
      }
      if (!existing) {
        try {
          existing = await graph.request(`/me/drive/items/${encodeURIComponent(parentId)}/children`, {
            method: 'POST',
            body: { name: segment, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
          });
          invalidateChildren(parentId);
        } catch (error) {
          if (error.status !== 409) throw error;
          existing = (await children(parentId, { fresh: true })).find((item) => item.name === segment && item.folder);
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
      if (folderIds.size < ONEDRIVE_FOLDERS.length) await children(rootId);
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

  async function resolveItem(path) {
    const segments = splitPath(path);
    const parentId = segments.length > 1
      ? await ensureFolder(segments.slice(0, -1))
      : await appRoot();
    const name = segments.at(-1);
    let item = (await children(parentId)).find((entry) => entry.name === name) ?? null;
    if (!item && !childrenCache.get(parentId)?.fresh) {
      item = (await children(parentId, { fresh: true })).find((entry) => entry.name === name) ?? null;
    }
    return { item, parentId, name };
  }

  async function readOnce(path) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { item, parentId } = await resolveItem(path);
      if (!item) return null;
      if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
      stats.contentReads += 1;
      // Content and revision metadata in parallel: if a writer lands
      // between them the eTags disagree and we re-read; if it lands
      // after both, the conditional write on this rev fails safely
      // and Push reviews again. No silent overwrite either way.
      const [content, after] = await Promise.all([
        graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/content`, { raw: true }),
        graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`),
      ]);
      if (after.eTag === item.eTag) return { text: content.text, rev: item.eTag };
      invalidateChildren(parentId);
      // Changed while reading: read once more so text and rev agree.
    }
    throw new OneDriveError('read-unstable', `${path} kept changing while it was being read. Try sync again.`);
  }
  async function read(path) {
    return withLayoutRecovery(() => readOnce(path));
  }

  async function statOnce(path) {
    // One scoped fresh listing of the known parent folder returns the
    // item revision without downloading content.
    const segments = splitPath(path);
    const parentId = segments.length > 1
      ? await ensureFolder(segments.slice(0, -1))
      : await appRoot();
    const item = (await children(parentId, { fresh: true }))
      .find((entry) => entry.name === segments.at(-1)) ?? null;
    return item && !item.folder ? { rev: item.eTag ?? null } : null;
  }
  async function stat(path) {
    return withLayoutRecovery(() => statOnce(path));
  }

  async function listEntries(prefix) {
    // Scoped index only: one known folder, names + revisions. This
    // is the normal-sync change check; it never searches the drive
    // or scans every app folder.
    const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (!clean) throw new OneDriveError('bad-path', 'list requires a folder prefix.');
    const folderId = await ensureFolder(splitPath(clean));
    return (await withLayoutRecovery(() => children(folderId, { fresh: true })))
      .filter((item) => !item.folder)
      .map((item) => ({ path: `${clean}/${item.name}`, rev: item.eTag ?? null }))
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
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
      throw new OneDriveError('bad-upload-url', 'Refused an unsafe upload address from Microsoft.');
    }
    return url.toString();
  }

  async function uploadBytes(uploadUrl, bytes) {
    let offset = 0;
    let failures = 0;
    let finalItem = null;
    while (offset < bytes.length) {
      const end = Math.min(offset + CHUNK_BYTES, bytes.length);
      let response;
      try {
        response = await fetchFn(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Length': String(end - offset),
            'Content-Range': `bytes ${offset}-${end - 1}/${bytes.length}`,
          },
          body: bytes.slice(offset, end),
        });
      } catch (error) {
        response = null;
        if (failures >= 3) throw new OneDriveError('upload-network', `Upload stopped: ${error.message}`);
      }
      if (response?.status === 202) { offset = end; failures = 0; continue; }
      if (response && (response.status === 200 || response.status === 201)) {
        finalItem = await response.json().catch(() => null);
        offset = end;
        continue;
      }
      failures += 1;
      if (failures > 3) {
        throw new OneDriveError('upload-failed', `Upload failed with HTTP ${response?.status ?? 'network error'}.`);
      }
      const retryAfter = Number(response?.headers?.get?.('retry-after'));
      await sleep(Number.isFinite(retryAfter) ? Math.min(retryAfter * 1000, 30_000) : 1000 * failures);
      // Ask the session which ranges it already holds, then resume.
      const status = await fetchFn(uploadUrl, { method: 'GET' }).then((r) => r.json()).catch(() => null);
      const next = status?.nextExpectedRanges?.[0];
      const resume = next ? Number(String(next).split('-')[0]) : NaN;
      if (Number.isFinite(resume) && resume >= 0 && resume < bytes.length) offset = resume;
    }
    return finalItem;
  }


  async function verifiedByHash(uploaded, bytes) {
    const expected = uploaded?.file?.hashes?.sha256Hash;
    if (!expected || !globalThis.crypto?.subtle) return false;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const hex = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hex.toLowerCase() !== String(expected).toLowerCase()) {
      throw new OneDriveError('write-unverified', 'Uploaded bytes do not match the hash Microsoft returned. Not reported as synced.');
    }
    return true;
  }

  async function writeOnce(path, text, expectedRev) {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length === 0) {
      throw new OneDriveError('empty-file', 'PIXIE never writes an empty file; refusing to upload zero bytes.');
    }
    const { item, parentId, name } = await resolveItem(path);
    if ((expectedRev ?? null) === null && item) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!item || item.eTag !== expectedRev)) throw new RevMismatch(path);

    // Fast path for a small edit to an existing file: one conditional
    // PUT content (If-Match on the reviewed revision) instead of
    // createUploadSession + upload PUT. Read-back verification below
    // is unchanged. Creates keep the fail-if-exists upload session,
    // and large files keep chunked resumable upload.
    if (item && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
      let uploaded;
      try {
        uploaded = await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/content`, {
          method: 'PUT',
          headers: { 'If-Match': expectedRev, 'Content-Type': 'text/plain; charset=utf-8' },
          body: bytes,
        });
      } catch (error) {
        // 412/409: revision moved. 404: item removed after review.
        // Both mean the reviewed revision is gone; Push re-reviews
        // and merges or conflicts instead of overwriting blindly.
        if ([404, 409, 412].includes(error.status)) throw new RevMismatch(path);
        throw error;
      }
      stats.writes += 1;
      invalidateChildren(parentId);
      if (uploaded?.id && uploaded?.eTag && await verifiedByHash(uploaded, bytes)) {
        return { rev: uploaded.eTag };
      }
      if (uploaded?.id && uploaded?.eTag) {
        stats.contentReads += 1;
        const content = await graph.request(
          `/me/drive/items/${encodeURIComponent(uploaded.id)}/content`, { raw: true },
        );
        if (content.text !== text) {
          throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
        }
        return { rev: uploaded.eTag };
      }
      const saved = await readOnce(path);
      if (!saved || saved.text !== text) {
        throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
      }
      return { rev: saved.rev };
    }

    let session;
    try {
      session = item
        ? await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/createUploadSession`, {
            method: 'POST',
            headers: { 'If-Match': expectedRev },
            body: { item: { '@microsoft.graph.conflictBehavior': 'replace' } },
          })
        : await graph.request(
            `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/createUploadSession`,
            {
              method: 'POST',
              body: { item: { '@microsoft.graph.conflictBehavior': 'fail', name } },
            },
          );
    } catch (error) {
      if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
      throw error;
    }
    if (!session?.uploadUrl) throw new OneDriveError('no-upload-session', 'Microsoft did not return an upload session.');
    stats.writes += 1;
    const uploaded = await uploadBytes(checkedUploadUrl(session.uploadUrl), bytes);
    invalidateChildren(parentId);

    // Read back by the uploaded item ID when Graph returns it; this
    // verifies identical bytes without rediscovering the folder.
    if (uploaded?.id && uploaded?.eTag && await verifiedByHash(uploaded, bytes)) {
      return { rev: uploaded.eTag };
    }
    if (uploaded?.id && uploaded?.eTag) {
      stats.contentReads += 1;
      const content = await graph.request(
        `/me/drive/items/${encodeURIComponent(uploaded.id)}/content`,
        { raw: true },
      );
      if (content.text !== text) {
        throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
      }
      return { rev: uploaded.eTag };
    }
    const saved = await readOnce(path);
    if (!saved || saved.text !== text) {
      throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
    }
    return { rev: saved.rev };
  }
  async function write(path, text, expectedRev) {
    return withLayoutRecovery(() => writeOnce(path, text, expectedRev));
  }

  async function removeOnce(path, expectedRev) {
    const { item, parentId } = await resolveItem(path);
    if (!item || item.folder || item.eTag !== expectedRev) throw new RevMismatch(path);
    try {
      await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: { 'If-Match': expectedRev },
      });
    } catch (error) {
      if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
      throw error;
    }
    stats.removes += 1;
    invalidateChildren(parentId);
    try {
      await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`);
      throw new OneDriveError('delete-unverified', `${path} still exists after delete. Not reported as cleaned.`);
    } catch (error) {
      if (error.status !== 404) throw error;
    }
    return { removed: true };
  }
  async function remove(path, expectedRev) {
    return withLayoutRecovery(() => removeOnce(path, expectedRev));
  }

  return {
    ensureLayout, read, stat, write, list, listEntries, remove,
    stats: () => ({ ...stats, graph: graph.stats?.() ?? null }),
  };
}
