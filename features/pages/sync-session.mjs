// PIXIE features/pages: daily multi-page sync session.
// Local-first over the proven sync engine and lifecycle. Normal
// sync is scoped: delta Pull of the known pages/ index, changed
// pages only, presence checked fresh before upload, delete/restore
// operations appended only for real transitions, and device-list or
// snapshot work kept off the page-edit critical path. Conflicts are
// returned explicitly; nothing is silently overwritten or revived.
// Tag definitions (tags/ scope) refresh only explicitly or when
// a page references an unknown tag id. Pages never imports Tags:
// the composition root (app/registry) injects the tag
// session factory, and background acknowledgement/tag work runs
// through the injected background guard (account gate rechecked
// inside the cross-tab operation lock), never around it.
//
// Division: this file only builds the engine/lifecycle, the one
// mutable session state object (S), and the shared ctx, then
// installs one module per responsibility from features/pages/sync/:
// metrics, session-state, relations, background, presence-guard,
// transitions, pull, push, operations, maintenance. Each module
// registers its functions on ctx; cross-module calls go through
// ctx, so changing one responsibility touches one file.
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { createSessionState } from './sync/state-shape.mjs';
import { installSyncModules } from './sync/modules.mjs';
import { createPageOps } from './sync/page-ops.mjs';
import { createStateIo } from './sync/state-io.mjs';
import { createStatusView } from './sync/status-view.mjs';
import { wireSession } from './sync/wiring.mjs';

export function createSyncSession({
  store,
  deviceId,
  appVersion = '',
  deviceName = () => 'Unnamed device',
  createTagSession,
  backgroundGuard = async (action) => ({ status: 'ran', value: await action() }),
  onBackgroundSettled = () => {},
  backgroundRetryMs = 1_000,
  backgroundMaxRetries = 30,
} = {}) {
  if (typeof createTagSession !== 'function') {
    throw new Error('sync session requires an injected tag session factory (composition root)');
  }
  const engine = createSyncEngine({ store, deviceId });
  const lifecycle = createLifecycle({ store });
  // The one mutable session state object. Modules read/write
  // S.<field>; no module keeps a private copy of another
  // module's state.
  const S = createSessionState();
  // A fresh deactivation check covers uploads started within this
  // window (one sync operation). Deactivation before the window is
  // always caught; the race inside the window is the same race
  // that already existed between check and conditional PUT.
  const ACTIVE_WINDOW_MS = 15_000;
  const ctx = {
    store, deviceId, appVersion, deviceName, engine, lifecycle, backgroundGuard,
    onBackgroundSettled, backgroundRetryMs, backgroundMaxRetries,
    ACTIVE_WINDOW_MS, state: S, tagSession: null,
  };
  installSyncModules(ctx);

  wireSession(ctx, { createTagSession, store, engine });

  // Facade only: raw engine/lifecycle never leak to UI or tests. Callers get
  // named operations, the page operations, the state import/export and the
  // status view, plus the injected tag port.
  return {
    ...createPageOps(ctx, S),
    ...createStateIo(ctx, S),
    ...createStatusView(ctx, S),
    pull: ctx.pull,
    syncAll: ctx.syncAll,
    pushPage: ctx.pushPage,
    pushDirty: ctx.pushDirty,
    resolvePage: ctx.resolvePage,
    refreshDevices: ctx.refreshDevices,
    createSnapshot: ctx.createSnapshot,
    previewSnapshotRetention: ctx.previewSnapshotRetention,
    pruneSnapshotRetention: ctx.pruneSnapshotRetention,
    runAutomation: ctx.runAutomation,
    cleanup: ctx.cleanup,
    tags: ctx.tagSession,
    listTags: () => ctx.tagSession.list(),
    tagHeldIssues: () => ctx.tagSession.heldIssues(),
    tagUnknownIds: () => ctx.tagSession.unknownIds(),
  };
}
