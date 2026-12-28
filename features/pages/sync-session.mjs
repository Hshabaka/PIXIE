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
import { createPage, normalizePage } from '../../core/page.mjs';
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { deleteParentPlan } from '../../core/page-tree.mjs';
import { PROOF_PAGE_ID } from './page-library.mjs';
import { installMetrics } from './sync/metrics.mjs';
import { installSessionState } from './sync/session-state.mjs';
import { installRelations } from './sync/relations.mjs';
import { installBackground } from './sync/background.mjs';
import { installPresenceGuard } from './sync/presence-guard.mjs';
import { installVersionGuard } from './sync/version-guard.mjs';
import { installTransitions } from './sync/transitions.mjs';
import { installPull } from './sync/pull.mjs';
import { installPush } from './sync/push.mjs';
import { installOperations } from './sync/operations.mjs';
import { installMaintenance } from './sync/maintenance.mjs';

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
  const S = {
    appliedOp: 0,
    ownActive: true,
    ownName: '',
    presenceKnown: false,
    pendingOps: [],
    conflicts: new Map(),
    heldIds: new Set(),
    pullIndex: null, // pageId -> rev from the latest scoped Pull index
    pullIndexComplete: false, // true only for a full scoped pages index, not write-seeded entries
    pullItemIds: new Map(), // pageId -> reviewed item id (conditional PUT guard is rev)
    pullHeldEntries: new Map(), // exact remote entries Pull already fetched
    ownCard: null, // persisted own presence card (rev seeds fresh stat)
    activeCheckedAt: 0, // fresh active check validity window start
    deferredWatermarkCheck: false, // clean fetched Pull owes one later check
    sequenceRefreshNeeded: false, // fetched Pull may hide other-device ops; refresh before allocating
    verifiedSnapshotSeq: null, // coverage proved by content readback this session
    locallyAuthoredUnknownTagIds: new Set(),
    presenceEnsurePromise: null, // one first-registration, never a race
    activeCheckPromise: null, // parallel pushes share one fresh stat
    finishQueue: Promise.resolve(), // operation-record appends never race
    presenceIdentityPromise: null, // own-card item id resolve overlapped with watermark
    ackPromise: null, // background deferred-watermark acknowledgement
    ownCardVerified: false, // persisted card rev trusted only after fresh check/write this session
    presenceRefreshPromise: null,
    ownAppendAckDebt: false, // own append in this sync earns background ack
    tagRefreshPromise: null, // unknown-tag display refresh off page-sync path
    queuedTagRefreshIds: new Set(),
    tagRefreshWarningState: '',
    lastTagRefresh: null,
  };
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
  installMetrics(ctx);
  installSessionState(ctx);
  installRelations(ctx);
  installBackground(ctx);
  installPresenceGuard(ctx);
  // Wraps requireActive, so it is installed after the presence
  // guard: activation first, then the old-build fence.
  installVersionGuard(ctx);
  installTransitions(ctx);
  installPull(ctx);
  installPush(ctx);
  installOperations(ctx);
  installMaintenance(ctx);

  // Tag definitions live in their own session over the tags/
  // scope. It shares this session's measured ledger, active
  // guard, and page Pull/Push, so every tag operation reports
  // the same explicit budget evidence as a page sync.
  ctx.tagSession = createTagSession({
    store,
    listPages: () => engine.listLocal(),
    pushPage: (page) => ctx.pushPage(page),
    pullPages: () => ctx.pull(),
    requireActive: (action) => ctx.requireActive(action),
    measured: ctx.measured,
    requestSnapshot: ctx.requestSnapshot,
    requestDelta: ctx.requestDelta,
  });

  ctx.pull = () => ctx.measured('pull', ctx.pullInner);
  ctx.pushPage = (page) => ctx.measured('push', () => ctx.pushPageInner(page));
  ctx.syncAll = () => ctx.measured('sync', ctx.syncAllInner);
  ctx.resolvePage = (page) => ctx.measured('resolve', () => ctx.resolvePageInner(page));
  ctx.refreshDevices = () => ctx.measured('refresh-devices', ctx.refreshDevicesInner);

  // Facade only: raw engine/lifecycle never leak to UI or
  // tests. Callers get named operations (markAbsent,
  // setDeviceActive, readOperations) and the injected tag port.
  return {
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
    createLocalPage: ({ id, title = '', lines = [], tags = [], date = null, icon = null, color = null, parentId = null, order = 0, tabId = null, links = [], taskDone = false, reminderAt = null, repeat = null }) => {
      const page = createPage({ id, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat });
      ctx.engine.setLocal(page);
      return page;
    },
    setLocal: (page) => ctx.engine.setLocal(normalizePage(page)),
    // Explicit delete intent. Default: children move to the
    // nearest live ancestor/root after the delete syncs. Cascade
    // deletes live descendants locally only when explicitly chosen;
    // each still syncs as its own numbered delete transition.
    deletePage: (page, { cascade = false } = {}) => {
      const plan = deleteParentPlan(ctx.candidatePages(page), page.id, { cascade });
      ctx.engine.setLocal({ ...normalizePage(page), deleted: true });
      for (const id of plan.cascadeIds) {
        const descendant = ctx.engine.getLocal(id);
        if (descendant && !descendant.deleted) {
          ctx.engine.setLocal({ ...descendant, deleted: true });
        }
      }
      return plan;
    },
    markAbsent: (page) => ctx.engine.markAbsent(page),
    absentIds: () => ctx.engine.exportState().absent ?? [],
    setDeviceActive: (targetDeviceId, active) =>
      ctx.lifecycle.setDeviceActive(targetDeviceId, active),
    deleteDevice: (targetDeviceId) => ctx.lifecycle.deleteDevice(targetDeviceId),
    readOperations: () => ctx.lifecycle.readOperations(),
    getLocal: (id) => ctx.engine.getLocal(id),
    listLocal: () => ctx.engine.listLocal(),
    isDirty: (page) => ctx.engine.isDirty(page.id, page),
    conflictFor: (id) => S.conflicts.get(id) ?? null,
    relationIssues: () => ctx.relationIssues(),
    tags: ctx.tagSession,
    listTags: () => ctx.tagSession.list(),
    tagHeldIssues: () => ctx.tagSession.heldIssues(),
    tagUnknownIds: () => ctx.tagSession.unknownIds(),
    heldFor: (id) => S.heldIds.has(id),
    reviewState: () => ({
      conflicts: [...S.conflicts.keys()],
      held: [...S.heldIds],
      dirty: ctx.engine.dirtyIds(PROOF_PAGE_ID),
      relationIssues: ctx.relationIssues(),
      pendingOps: S.pendingOps.map((op) => ({ ...op })),
      deferredWatermarkCheck: ctx.acknowledgementDebt(),
      tagHeld: ctx.tagSession.heldIssues(),
      tagUnknownIds: ctx.tagSession.unknownIds(),
      tagConflicts: ctx.tagSession.conflicts().map((conflict) => conflict.id),
    }),
    conflicts: () => [...S.conflicts.values()],
    exportState: () => ({
      engine: ctx.engine.exportState(),
      appliedOp: S.appliedOp,
      ownActive: S.ownActive,
      ownName: S.ownName,
      presenceKnown: S.presenceKnown,
      pendingOps: S.pendingOps,
      conflicts: [...S.conflicts.entries()],
      held: [...S.heldIds],
      ownCard: S.ownCard,
      presenceCards: ctx.lifecycle.exportPresenceCards?.() ?? [],
      snapshotState: ctx.lifecycle.exportSnapshotState?.() ?? null,
      operations: ctx.lifecycle.exportOperations?.() ?? [],
      sequence: ctx.lifecycle.exportSequence?.() ?? null,
      deferredWatermarkCheck: ctx.acknowledgementDebt(),
      sequenceRefreshNeeded: S.sequenceRefreshNeeded,
      locallyAuthoredUnknownTagIds: [...S.locallyAuthoredUnknownTagIds],
      tags: ctx.tagSession.exportState(),
    }),
    importState: (state) => {
      ctx.engine.importState(state?.engine);
      S.appliedOp = Number.isInteger(state?.appliedOp) ? state.appliedOp : 0;
      S.ownActive = state?.ownActive !== false;
      S.ownName = typeof state?.ownName === 'string' ? state.ownName : '';
      S.presenceKnown = state?.presenceKnown === true;
      S.pendingOps = Array.isArray(state?.pendingOps) ? state.pendingOps : [];
      S.conflicts = new Map(state?.conflicts ?? []);
      S.heldIds = new Set(state?.held ?? []);
      S.ownCard = state?.ownCard?.rev ? state.ownCard : null;
      S.ownCardVerified = false;
      if (S.ownCard) ctx.lifecycle.seedPresence?.(S.ownCard);
      ctx.lifecycle.seedPresenceCards?.(state?.presenceCards);
      ctx.lifecycle.seedSnapshotState?.(state?.snapshotState);
      ctx.lifecycle.seedOperations?.(state?.operations);
      ctx.lifecycle.seedSequence?.(state?.sequence);
      S.deferredWatermarkCheck = state?.deferredWatermarkCheck === true
        || (S.ownCard !== null && S.appliedOp > (S.ownCard.appliedOp ?? 0));
      S.sequenceRefreshNeeded = state?.sequenceRefreshNeeded === true;
      S.locallyAuthoredUnknownTagIds = new Set(
        Array.isArray(state?.locallyAuthoredUnknownTagIds)
          ? state.locallyAuthoredUnknownTagIds : [],
      );
      ctx.tagSession.importState(state?.tags);
    },
    status: () => ({ appliedOp: S.appliedOp, ownActive: S.ownActive, ownName: S.ownName, presenceKnown: S.presenceKnown, pendingOps: [...S.pendingOps], held: [...S.heldIds], relationIssues: ctx.relationIssues(), deferredWatermarkCheck: ctx.acknowledgementDebt(), ackPending: S.ackPromise !== null, tagRefreshPending: S.tagRefreshPromise !== null, tagRefreshWarning: S.tagRefreshWarningState, lastTagRefresh: S.lastTagRefresh, tagHeld: ctx.tagSession.heldIssues(), tagUnknownIds: ctx.tagSession.unknownIds() }),
    // Settles when a scheduled background acknowledgement lands
    // (or immediately when none is in flight). The UI persists
    // and re-renders on settle; tests await it for the ack proof.
    whenAcknowledged: () => S.ackPromise ?? Promise.resolve(null),
    // Settles when a scheduled background unknown-tag refresh
    // lands/fails; UI persists/re-renders, tests await the proof.
    whenTagsRefreshed: () => S.tagRefreshPromise ?? Promise.resolve(S.lastTagRefresh),
  };
}
