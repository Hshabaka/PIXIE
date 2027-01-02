// PIXIE data/onedrive/read: Scoped item resolve, content/metadata reads, stat, and folder index listing.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.
import { SELECT, OneDriveError, pathKind, splitPath, ONEDRIVE_FOLDERS } from './paths.mjs';


// ctx-contract: requires=appRoot,cacheItem,cachedItem,children,childrenMeta,ensureFolder,ensureLayout,graph,invalidateChildren,now,state,withLayoutRecovery install-requires=state provides=list,listEntries,listMirrorEntries,read,readContent,readContentOnce,readOnce,resolveItem,stat,statOnce
export function installRead(ctx) {
  const S = ctx.state;
async function resolveItem(path, reason = `${pathKind(path)}-resolve-index`) {
  const segments = splitPath(path);
  const parentId = segments.length > 1
    ? await ctx.ensureFolder(segments.slice(0, -1))
    : await ctx.appRoot();
  const name = segments.at(-1);
  let listing = await ctx.childrenMeta(parentId, { reason });
  let item = listing.items.find((entry) => entry.name === name) ?? null;
  // Absence from a cached listing is never proof: another device
  // may have created the record (operation, sequence, presence,
  // fence, page) inside the cache TTL, and trusting the stale
  // absence corrupts delete accounting and the watermark.
  // Presence is safe from cache (conditional writes guard the
  // revision); absence is re-proved with one fresh listing.
  if (!item && listing.fromCache) {
    listing = await ctx.childrenMeta(parentId, { fresh: true, reason });
    item = listing.items.find((entry) => entry.name === name) ?? null;
  }
  return { item, parentId, name, listingAgeMs: ctx.now() - listing.at };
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
    const { item, parentId, listingAgeMs } = await ctx.resolveItem(path);
    if (!item) return null;
    if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
    S.stats.contentReads += 1;
    if (listingAgeMs <= FRESH_LISTING_MS) {
      const kind = pathKind(path);
      const content = await ctx.graph.request(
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
      ctx.graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/content`, {
        raw: true, reason: reason ? `${reason}-content` : `${kind}-read-content`,
      }),
      ctx.graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`, {
        reason: reason ? `${reason}-metadata` : `${kind}-read-metadata`,
      }),
    ]);
    if (after.eTag === item.eTag) return { text: content.text, rev: item.eTag, id: item.id };
    ctx.invalidateChildren(parentId);
    // Changed while reading: read once more so text and rev agree.
  }
  throw new OneDriveError('read-unstable', `${path} kept changing while it was being read. Try sync again.`);
}
async function read(path, options = {}) {
  return ctx.withLayoutRecovery(() => ctx.readOnce(path, options));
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
  const cached = ctx.cachedItem(path);
  if (cached?.id && knownRev && cached.rev === knownRev) {
    try {
      S.stats.contentReads += 1;
      const content = await ctx.graph.request(
        `/me/drive/items/${encodeURIComponent(cached.id)}/content`,
        { raw: true, reason: reason ? `${reason}-content` : `${pathKind(path)}-read-content` },
      );
      return { text: content.text, rev: cached.rev, id: cached.id };
    } catch (error) {
      if (error?.status !== 404) throw error;
      S.itemCache.delete(path);
    }
  }
  const { item } = await ctx.resolveItem(path);
  if (!item) return null;
  if (item.folder) throw new OneDriveError('is-folder', `${path} is a folder, not a file.`);
  S.stats.contentReads += 1;
  const content = await ctx.graph.request(
    `/me/drive/items/${encodeURIComponent(item.id)}/content`,
    { raw: true, reason: reason ? `${reason}-content` : `${pathKind(path)}-read-content` },
  );
  return { text: content.text, rev: item.eTag, id: item.id };
}
async function readContent(path, options = {}) {
  return ctx.withLayoutRecovery(() => ctx.readContentOnce(path, options));
}

async function statOnce(path, { reason = null } = {}) {
  // One scoped fresh listing of the known parent folder returns the
  // item revision without downloading content.
  const segments = splitPath(path);
  const parentId = segments.length > 1
    ? await ctx.ensureFolder(segments.slice(0, -1))
    : await ctx.appRoot();
  const item = (await ctx.children(parentId, {
    fresh: true,
    reason: reason ?? (segments[0] === 'devices' ? 'device-active-stat' : `${pathKind(path)}-stat`),
  })).find((entry) => entry.name === segments.at(-1)) ?? null;
  return item && !item.folder ? { rev: item.eTag ?? null, id: item.id } : null;
}
async function stat(path, options = {}) {
  return ctx.withLayoutRecovery(() => ctx.statOnce(path, options));
}

// Scoped delta index for pages/: the app-folder delta feed
// (already the mirror's provider contract) enumerates once,
// then each Pull pays one delta request for changes since the
// saved deltaLink instead of one children page per 200 pages
// (25 requests at 5000 pages). The returned index is the full
// pages/ entry list, so callers keep exact absence semantics:
// deleted/moved/renamed items leave the index by item id, and
// a 410/malformed feed falls back to a full fresh enumeration
// rather than trusting a partial index. Own writes update the
// index through cacheItem/forgetItem, so a just-written page is
// never absent from its own next index.
async function pagesDeltaEntries(reason) {
  await ctx.ensureLayout();
  const pagesId = S.folderIds.get('pages');
  if (!pagesId || !S.rootId) throw new OneDriveError('no-layout', 'PIXIE layout is not ready.');
  if (!S.pagesDelta) S.pagesDelta = { link: null, byId: new Map(), promise: null };
  const state = S.pagesDelta;
  if (state.promise) return state.promise;
  state.promise = (async () => {
    const apply = (item) => {
      if (!item?.id) return;
      if (item.folder && item.name === 'pages'
        && item.parentReference?.id === S.rootId) {
        S.folderIds.set('pages', item.id);
        return;
      }
      const inPages = !item.folder && !item.deleted
        && item.parentReference?.id === S.folderIds.get('pages')
        && typeof item.name === 'string' && item.name;
      if (!inPages) { state.byId.delete(item.id); return; }
      const path = `pages/${item.name}`;
      state.byId.set(item.id, {
        path, rev: item.eTag ?? null, id: item.id,
        ...(Number.isFinite(item.size) ? { size: item.size } : {}),
      });
      ctx.cacheItem(path, {
        id: item.id, parentId: item.parentReference.id, rev: item.eTag ?? null,
      });
    };
    let next = state.link
      ?? `/me/drive/items/${encodeURIComponent(S.rootId)}/delta`
        + '?$select=id,name,eTag,file,folder,deleted,parentReference,size&$top=200';
    const enumerating = !state.link;
    if (enumerating) state.byId.clear();
    let deltaLink = null;
    while (next) {
      const page = await ctx.graph.request(next, { reason });
      if (!Array.isArray(page?.value)) {
        throw new OneDriveError('delta-malformed', 'Microsoft returned a malformed delta feed.');
      }
      for (const item of page.value) apply(item);
      next = page['@odata.nextLink'] ?? null;
      deltaLink = page['@odata.deltaLink'] ?? deltaLink;
    }
    if (!deltaLink) {
      throw new OneDriveError('delta-malformed', 'Microsoft returned no delta token.');
    }
    state.link = deltaLink;
    // The delta index is also the pages children listing a
    // following page read resolves against, so that read stays
    // content-only instead of paying a resolve listing.
    S.childrenCache.set(S.folderIds.get('pages'), {
      items: [...state.byId.values()].map((entry) => ({
        id: entry.id, name: entry.path.slice('pages/'.length), eTag: entry.rev,
      })),
      at: ctx.now(),
    });
    return [...state.byId.values()]
      .map((entry) => ({ ...entry }))
      .sort((a, b) => a.path.localeCompare(b.path));
  })().finally(() => { state.promise = null; });
  return state.promise;
}

async function listEntries(prefix, { reason = null } = {}) {
  // Scoped index only: one known folder, names + revisions. This
  // is the normal-sync change check; it never searches the drive
  // or scans every app folder.
  const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
  if (!clean) throw new OneDriveError('bad-path', 'list requires a folder prefix.');
  if (clean === 'pages') {
    try {
      return await ctx.withLayoutRecovery(
        () => pagesDeltaEntries(reason ?? 'pages-index'));
    } catch (error) {
      // Expired token (410) or a malformed feed: discard the
      // index and re-enumerate fresh below. Any other failure
      // fails closed instead of returning a stale index.
      if (error?.status !== 410 && error?.code !== 'delta-malformed') throw error;
      S.pagesDelta = null;
      try {
        return await pagesDeltaEntries(reason ?? 'pages-index');
      } catch (retryError) {
        if (retryError?.code !== 'delta-malformed') throw retryError;
        S.pagesDelta = null;
      }
    }
  }
  const folderId = await ctx.ensureFolder(splitPath(clean));
  return (await ctx.withLayoutRecovery(() => ctx.children(folderId, {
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
  return (await ctx.listEntries(prefix)).map((entry) => entry.path);
}
// One scoped delta listing of the app folder for the mirror,
// filtered to the known folders, instead of one children
// listing per folder on every mirror run. Normal sync never
// uses this; it stays on its single pages/ index.
async function listMirrorEntries(folders = ONEDRIVE_FOLDERS) {
  await ctx.ensureLayout();
  const allowed = new Set(folders);
  const folderById = new Map([...S.folderIds.entries()]
    .filter(([name]) => allowed.has(name)).map(([name, id]) => [id, name]));
  const entries = [];
  let next = `/me/drive/items/${encodeURIComponent(S.rootId)}/delta`
    + '?$select=id,name,eTag,file,folder,deleted,parentReference,size&$top=200';
  while (next) {
    const page = await ctx.graph.request(next, { reason: 'mirror-index' });
    for (const item of page.value ?? []) {
      if (item.folder && allowed.has(item.name) && item.parentReference?.id === S.rootId) {
        folderById.set(item.id, item.name);
        S.folderIds.set(item.name, item.id);
        continue;
      }
      const folder = folderById.get(item.parentReference?.id);
      if (!folder || item.folder || item.deleted) continue;
      const path = `${folder}/${item.name}`;
      entries.push({
        path, rev: item.eTag ?? null, id: item.id ?? null,
        ...(Number.isFinite(item.size) ? { size: item.size } : {}),
      });
      ctx.cacheItem(path, { id: item.id, parentId: item.parentReference.id, rev: item.eTag ?? null });
    }
    next = page['@odata.nextLink'] ?? null;
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}
  Object.assign(ctx, { resolveItem, readOnce, read, readContentOnce, readContent, statOnce, stat, listEntries, list, listMirrorEntries });
}
