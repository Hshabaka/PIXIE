// PIXIE data: OneDrive store over the provider contract.
// Everything lives inside the app folder (Files.ReadWrite.AppFolder)
// in organized folders. Items are addressed by verified item id
// after the app root is resolved; folders are created by parent id
// with conflictBehavior fail. Every small create (page, tag,
// presence, snapshot, operation, sequence) uses one create-only
// PUT; only large files keep a resumable upload session. Updates
// carry If-Match with the revision last read, and every write is
// verified before it is reported as saved: by the QuickXorHash
// (guaranteed for OneDrive home and work/school) or SHA-1 hash
// Graph returns in the write response; Microsoft documents
// sha256Hash as unsupported, so it is never relied on. Only when
// Graph returns no usable hash does a named read-back request
// verify the stored bytes. The preauthenticated upload URL is
// accepted only over HTTPS without credentials or a fragment, and
// no Authorization header is ever sent to it. Known app-folder IDs
// are cached on this device so normal sync does not rediscover the
// layout on every Pull; a stale cached ID is cleared and
// rediscovered once, inside the app folder only.
//
// Division: pure paths/hash/contract helpers live in
// data/onedrive/paths.mjs (re-exported here). This file only builds
// the one mutable store state object (S), seeds it from the
// persisted layout cache, and installs one module per
// responsibility from data/onedrive/: layout, read, upload,
// write-small, write, remove. Each module registers its functions
// on ctx; cross-module calls go through ctx.
import { ONEDRIVE_FOLDERS, LAYOUT_KEY, ONEDRIVE_CACHE_CONTRACT, defaultStorage } from './onedrive/paths.mjs';
import { installLayout } from './onedrive/layout.mjs';
import { installRead } from './onedrive/read.mjs';
import { installUpload } from './onedrive/upload.mjs';
import { installWriteSmall } from './onedrive/write-small.mjs';
import { installWrite } from './onedrive/write.mjs';
import { installRemove } from './onedrive/remove.mjs';

export {
  ONEDRIVE_FOLDERS, ONEDRIVE_CACHE_CONTRACT, OneDriveError, quickXorHash,
} from './onedrive/paths.mjs';

// ctx-root: initial=fetchFn,graph,now,sleep,state,storage provides=-
export function createOneDriveStore({
  graph,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  storage = defaultStorage(),
  now = () => Date.now(),
} = {}) {
  if (!graph?.request) throw new Error('onedrive store requires a graph client');
  // The one mutable store state object. No module keeps a private
  // copy of another module's state.
  const S = {
    rootId: null,
    folderIds: new Map(), // 'pages' or 'a/b' -> item id
    childrenCache: new Map(), // folder id -> { items, fresh, at }
    itemCache: new Map(), // path -> { id, parentId, rev, at }
    uploadSessions: new Map(), // path -> resumable session state
    pagesDelta: null, // { link, byId: Map<itemId, entry>, promise } scoped delta index
    stats: { childrenRequests: 0, contentReads: 0, writes: 0, removes: 0, layoutRecoveries: 0 },
    layoutPromise: null,
    layoutReady: false,
    layoutFromCache: false,
  };
  try {
    const saved = JSON.parse(storage?.getItem(LAYOUT_KEY) ?? 'null');
    if (saved?.version === ONEDRIVE_CACHE_CONTRACT.layoutVersion
        && Number.isFinite(saved.expiresAt) && saved.expiresAt > now()
        && typeof saved.rootId === 'string' && saved.rootId
        && saved.folders && typeof saved.folders === 'object') {
      S.rootId = saved.rootId;
      for (const folder of ONEDRIVE_FOLDERS) {
        if (typeof saved.folders[folder] === 'string') S.folderIds.set(folder, saved.folders[folder]);
      }
      S.layoutReady = S.folderIds.size === ONEDRIVE_FOLDERS.length;
      S.layoutFromCache = S.layoutReady;
    }
  } catch { /* rediscover inside the app folder */ }
  const ctx = { graph, fetchFn, sleep, storage, now, state: S };
  installLayout(ctx);
  installRead(ctx);
  installUpload(ctx);
  installWriteSmall(ctx);
  installWrite(ctx);
  installRemove(ctx);
  return {
    ensureLayout: ctx.ensureLayout,
    read: ctx.read,
    readContent: ctx.readContent,
    stat: ctx.stat,
    write: ctx.write,
    list: ctx.list,
    listEntries: ctx.listEntries,
    listMirrorEntries: ctx.listMirrorEntries,
    remove: ctx.remove,
    knownItem: ctx.knownItem,
    clearCachedLayout: ctx.clearLayoutCache,
    stats: () => ({ ...S.stats, graph: graph.stats?.() ?? null }),
  };
}
