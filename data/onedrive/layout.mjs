// PIXIE data/onedrive/layout: Persisted layout cache, item/children caches, folder discovery, ensureLayout, and stale-layout recovery.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.
import { ONEDRIVE_FOLDERS, SELECT, LAYOUT_KEY, ONEDRIVE_CACHE_CONTRACT, OneDriveError } from './paths.mjs';


// ctx-contract: requires=graph,now,state,storage install-requires=state provides=appRoot,cacheItem,cachedItem,children,childrenMeta,clearLayoutCache,ensureFolder,ensureLayout,forgetItem,invalidateChildren,knownItem,saveLayout,withLayoutRecovery
export function installLayout(ctx) {
  const S = ctx.state;
function saveLayout() {
  try {
    const savedAt = ctx.now();
    ctx.storage?.setItem(LAYOUT_KEY, JSON.stringify({
      version: ONEDRIVE_CACHE_CONTRACT.layoutVersion,
      savedAt,
      expiresAt: savedAt + ONEDRIVE_CACHE_CONTRACT.layoutTtlMs,
      rootId: S.rootId,
      folders: Object.fromEntries(S.folderIds),
    }));
  } catch { /* in-memory cache still applies */ }
}
function clearLayoutCache() {
  S.rootId = null;
  S.folderIds.clear();
  S.childrenCache.clear();
  S.itemCache.clear();
  S.pagesDelta = null;
  // Resumable upload sessions are bearer-capability URLs bound
  // to the layout/account they were allocated under; a cache
  // clear (layout recovery, account change) must not let a
  // later write resume into the previous session.
  S.uploadSessions.clear();
  S.layoutReady = false;
  S.layoutFromCache = false;
  try { ctx.storage?.removeItem(LAYOUT_KEY); } catch { /* ignore */ }
}

function cacheItem(path, entry) {
  if (!entry?.id) return;
  S.itemCache.set(path, { ...entry, at: ctx.now() });
  // Keep every cached index that names this item at the same
  // revision: a stale cached index entry must not later prove
  // an old revision (or, after a rename, an old name) current.
  const name = path.split('/').at(-1);
  for (const cached of S.childrenCache.values()) {
    const item = cached.items.find((candidate) => candidate.id === entry.id);
    if (item) { item.eTag = entry.rev ?? item.eTag; item.name = name; }
  }
  if (S.pagesDelta && path.startsWith('pages/')) {
    S.pagesDelta.byId.set(entry.id, {
      path, rev: entry.rev ?? null, id: entry.id,
      ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
    });
  }
}
function forgetItem(path) {
  const known = S.itemCache.get(path);
  S.itemCache.delete(path);
  const name = path.split('/').at(-1);
  for (const cached of S.childrenCache.values()) {
    cached.items = cached.items.filter((item) =>
      item.id !== known?.id && item.name !== name);
  }
  if (S.pagesDelta) {
    for (const [id, entry] of S.pagesDelta.byId) {
      if (id === known?.id || entry.path === path) S.pagesDelta.byId.delete(id);
    }
  }
}
function cachedItem(path) {
  const entry = S.itemCache.get(path);
  if (!entry) return null;
  if (ctx.now() - (entry.at ?? 0) > ONEDRIVE_CACHE_CONTRACT.itemTtlMs) {
    S.itemCache.delete(path);
    return null;
  }
  return entry;
}

// Peek only: a caller holding the exact reviewed revision can
// address its conditional write directly when this session
// already proved the item id. No request is made here.
function knownItem(path, expectedRev) {
  const entry = ctx.cachedItem(path);
  return entry?.id && entry.rev === expectedRev
    ? { id: entry.id, rev: entry.rev } : null;
}

async function childrenMeta(parentId, { fresh = false, reason = 'children-index' } = {}) {
  const cached = S.childrenCache.get(parentId);
  if (!fresh && cached
      && ctx.now() - cached.at <= ONEDRIVE_CACHE_CONTRACT.childrenTtlMs) {
    return { items: cached.items, fromCache: true, at: cached.at };
  }
  S.stats.childrenRequests += 1;
  const items = [];
  let next = `/me/drive/items/${encodeURIComponent(parentId)}/children?${SELECT}`;
  while (next) {
    const page = await ctx.graph.request(next, { reason });
    items.push(...(page.value ?? []));
    next = page['@odata.nextLink'] ?? null;
  }
  const at = ctx.now();
  S.childrenCache.set(parentId, { items, at });
  const folder = [...S.folderIds.entries()].find(([, id]) => id === parentId)?.[0];
  if (folder) {
    for (const item of items) {
      if (!item.folder) ctx.cacheItem(`${folder}/${item.name}`, {
        id: item.id, parentId, rev: item.eTag ?? null,
      });
    }
  }
  return { items, fromCache: false, at };
}
async function children(parentId, options = {}) {
  return (await ctx.childrenMeta(parentId, options)).items;
}
function invalidateChildren(parentId) {
  if (parentId) S.childrenCache.delete(parentId);
}

async function appRoot() {
  if (S.rootId) return S.rootId;
  const root = await ctx.graph.request(`/me/drive/special/approot?${SELECT}`, { reason: 'layout-approot' });
  if (!root?.id) throw new OneDriveError('no-approot', 'Microsoft did not return the PIXIE app folder.');
  S.rootId = root.id;
  return S.rootId;
}

async function ensureFolder(segments) {
  let parentId = await ctx.appRoot();
  let prefix = '';
  for (const segment of segments) {
    prefix = prefix ? `${prefix}/${segment}` : segment;
    if (S.folderIds.has(prefix)) { parentId = S.folderIds.get(prefix); continue; }
    let existing = (await ctx.children(parentId, { reason: 'layout-index' })).find((item) => item.name === segment);
    if (existing && !existing.folder) {
      throw new OneDriveError('layout-conflict', `A file named "${segment}" blocks the PIXIE folder of the same name.`);
    }
    if (!existing) {
      try {
        existing = await ctx.graph.request(`/me/drive/items/${encodeURIComponent(parentId)}/children`, {
          method: 'POST', reason: 'layout-create-folder',
          body: { name: segment, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
        });
        ctx.invalidateChildren(parentId);
      } catch (error) {
        if (error.status !== 409) throw error;
        existing = (await ctx.children(parentId, { fresh: true, reason: 'layout-index' })).find((item) => item.name === segment && item.folder);
        if (!existing) throw error;
      }
    }
    S.folderIds.set(prefix, existing.id);
    ctx.saveLayout();
    parentId = existing.id;
  }
  return parentId;
}

async function ensureLayout() {
  if (S.layoutReady) return { folders: [...ONEDRIVE_FOLDERS], cached: true };
  S.layoutPromise ??= (async () => {
    await ctx.appRoot();
    // One scoped root listing seeds every known folder; missing
    // folders are then created in parallel by parent ID.
    if (S.folderIds.size < ONEDRIVE_FOLDERS.length) await ctx.children(S.rootId, { reason: 'layout-index' });
    await Promise.all(ONEDRIVE_FOLDERS.map((folder) => ctx.ensureFolder([folder])));
    S.layoutReady = true;
    ctx.saveLayout();
    return { folders: [...ONEDRIVE_FOLDERS], cached: false };
  })().finally(() => { S.layoutPromise = null; });
  return S.layoutPromise;
}

async function withLayoutRecovery(action) {
  try {
    return await action();
  } catch (error) {
    if (!S.layoutFromCache || error?.status !== 404) throw error;
    S.stats.layoutRecoveries += 1;
    ctx.clearLayoutCache();
    await ctx.ensureLayout();
    return action();
  }
}
  Object.assign(ctx, { saveLayout, clearLayoutCache, cacheItem, forgetItem, cachedItem, knownItem, children, childrenMeta, invalidateChildren, appRoot, ensureFolder, ensureLayout, withLayoutRecovery });
}
