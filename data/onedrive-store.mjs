// PIXIE data: OneDrive store over the provider contract.
// Everything lives inside the app folder (Files.ReadWrite.AppFolder)
// in organized folders. Items are addressed by verified item id
// after the app root is resolved; folders are created by parent id
// with conflictBehavior fail. Writes go through an upload session:
// create-only uses conflictBehavior fail, updates carry If-Match
// with the revision last read, and every write is read back and
// compared before it is reported as saved. The preauthenticated
// upload URL is accepted only over HTTPS without credentials or a
// fragment, and no Authorization header is ever sent to it.
import { RevMismatch } from './provider-contract.mjs';

export const ONEDRIVE_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

const CHUNK_BYTES = 10 * 320 * 1024; // Graph requires 320 KiB multiples.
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

export function createOneDriveStore({
  graph,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (!graph?.request) throw new Error('onedrive store requires a graph client');
  let rootId = null;
  const folderIds = new Map(); // 'pages' or 'a/b' -> item id
  const childrenCache = new Map(); // folder id -> items (session only)
  const stats = { childrenRequests: 0, contentReads: 0, writes: 0, removes: 0 };

  async function children(parentId, { fresh = false } = {}) {
    if (!fresh && childrenCache.has(parentId)) return childrenCache.get(parentId);
    stats.childrenRequests += 1;
    const items = [];
    let next = `/me/drive/items/${encodeURIComponent(parentId)}/children?${SELECT}`;
    while (next) {
      const page = await graph.request(next);
      items.push(...(page.value ?? []));
      next = page['@odata.nextLink'] ?? null;
    }
    childrenCache.set(parentId, items);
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
        } catch (error) {
          if (error.status !== 409) throw error;
          existing = (await children(parentId)).find((item) => item.name === segment && item.folder);
          if (!existing) throw error;
        }
      }
      invalidateChildren(parentId);
      folderIds.set(prefix, existing.id);
      parentId = existing.id;
    }
    return parentId;
  }

  async function ensureLayout() {
    await appRoot();
    for (const folder of ONEDRIVE_FOLDERS) await ensureFolder([folder]);
    return { folders: [...ONEDRIVE_FOLDERS] };
  }

  async function resolveItem(path) {
    const segments = splitPath(path);
    const parentId = await ensureFolder(segments.slice(0, -1));
    const name = segments.at(-1);
    const item = (await children(parentId)).find((entry) => entry.name === name) ?? null;
    return { item, parentId, name };
  }

  async function read(path) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { item } = await resolveItem(path);
      if (!item) return null;
      if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
      stats.contentReads += 1;
      const content = await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/content`, { raw: true });
      const after = await graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`);
      if (after.eTag === item.eTag) return { text: content.text, rev: item.eTag };
      // Changed while reading: read once more so text and rev agree.
    }
    throw new OneDriveError('read-unstable', `${path} kept changing while it was being read. Try sync again.`);
  }

  async function listEntries(prefix) {
    // Scoped index only: one known folder, names + revisions. This
    // is the normal-sync change check; it never searches the drive
    // or scans every app folder.
    const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (!clean) throw new OneDriveError('bad-path', 'list requires a folder prefix.');
    const folderId = await ensureFolder(splitPath(clean));
    return (await children(folderId, { fresh: true }))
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

  async function write(path, text, expectedRev) {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length === 0) {
      throw new OneDriveError('empty-file', 'PIXIE never writes an empty file; refusing to upload zero bytes.');
    }
    const { item, parentId, name } = await resolveItem(path);
    if ((expectedRev ?? null) === null && item) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!item || item.eTag !== expectedRev)) throw new RevMismatch(path);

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
    await uploadBytes(checkedUploadUrl(session.uploadUrl), bytes);
    invalidateChildren(parentId);

    const saved = await read(path);
    if (!saved || saved.text !== text) {
      throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
    }
    return { rev: saved.rev };
  }

  async function remove(path, expectedRev) {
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
    const after = await read(path);
    if (after) {
      throw new OneDriveError('delete-unverified', `${path} still exists after delete. Not reported as cleaned.`);
    }
    return { removed: true };
  }

  return { ensureLayout, read, write, list, listEntries, remove, stats: () => ({ ...stats }) };
}
