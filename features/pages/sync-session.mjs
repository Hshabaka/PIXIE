// PIXIE features/pages: daily multi-page sync session.
// Local-first over the proven sync engine and lifecycle. Normal
// sync is scoped: delta Pull of the known pages/ index, changed
// pages only, presence checked fresh before upload, delete/restore
// operations appended only for real transitions, and device-list or
// snapshot work kept off the page-edit critical path. Conflicts are
// returned explicitly; nothing is silently overwritten or revived.
import { createPage, pagePath, parsePage, serializePage } from '../../core/page.mjs';
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { PROOF_PAGE_ID } from './page-library.mjs';

export function createSyncSession({ store, deviceId, deviceName = () => 'Unnamed device' } = {}) {
  const engine = createSyncEngine({ store, deviceId });
  const lifecycle = createLifecycle({ store });
  let appliedOp = 0;
  let ownActive = true;
  let ownName = '';
  let presenceKnown = false;
  let pendingOps = [];
  let conflicts = new Map();
  let heldIds = new Set();
  let pullIndex = null; // pageId -> rev from the latest scoped Pull index
  let ownCard = null; // persisted own presence card (rev seeds fresh stat)
  let activeCheckedAt = 0; // fresh active check validity window start
  // A fresh deactivation check covers uploads started within this
  // window (one sync operation). Deactivation before the window is
  // always caught; the race inside the window is the same race
  // that already existed between check and conditional PUT.
  const ACTIVE_WINDOW_MS = 15_000;

  function requestSnapshot() {
    const stats = store.stats?.() ?? {};
    return {
      graphRequests: stats.graph?.requests ?? null,
      graphMs: stats.graph?.durationMs ?? null,
      authMs: stats.graph?.authMs ?? null,
      childrenRequests: stats.childrenRequests ?? null,
      contentReads: stats.contentReads ?? null,
      writes: stats.writes ?? null,
      ledger: stats.graph?.ledger ?? [],
    };
  }
  function requestDelta(before) {
    const after = requestSnapshot();
    const delta = Object.fromEntries(Object.entries(after)
      .filter(([key]) => key !== 'ledger')
      .map(([key, value]) => [
        key,
        value === null || before[key] === null ? value : value - before[key],
      ]));
    // Actual per-request ledger for this operation: reason,
    // method, status, duration. No budget text substitutes for it.
    delta.ledger = after.ledger.slice(before.ledger?.length ?? 0);
    return delta;
  }
  function attachFailure(error, started, requestsBefore, operation) {
    if (error && typeof error === 'object') {
      const requests = requestDelta(requestsBefore);
      const failed = [...(requests.ledger ?? [])].reverse()
        .find((entry) => entry.status === 0 || entry.status >= 400) ?? null;
      error.syncDiagnostics = {
        operation,
        // Inner phase survives outer wrapping: syncAll reports the
        // whole ledger/duration, failedPhase names where it broke.
        failedPhase: error.syncDiagnostics?.failedPhase
          ?? error.reason ?? failed?.reason ?? operation,
        durationMs: Math.round(performance.now() - started),
        requests,
        failedRequest: failed,
        dirty: engine.listLocal()
          .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page))
          .map((page) => page.id),
        held: [...heldIds],
        conflicts: [...conflicts.keys()],
        pendingOps: pendingOps.map((op) => ({ ...op })),
        appliedOp,
      };
    }
    return error;
  }
  async function measured(operation, action) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try { return await action(); } catch (error) {
      throw attachFailure(error, started, requestsBefore, operation);
    }
  }
  function rememberCard(card) {
    if (!card) return card;
    if (card.rev) ownCard = card;
    ownActive = card.active;
    ownName = card.name && card.name !== deviceId ? card.name : ownName;
    presenceKnown = true;
    appliedOp = Math.max(appliedOp, card.appliedOp);
    return card;
  }

  async function cloudPage(id) {
    const entry = await store.read(pagePath(id));
    return entry ? { page: parsePage(entry.text), rev: entry.rev } : null;
  }
  async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false, fresh = false } = {}) {
    const card = acknowledgeWatermark
      ? await lifecycle.acknowledgeOperationWatermark({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      })
      : await lifecycle.upsertPresence({
        deviceId, name: deviceName(), appliedOp, lastSyncAt, fresh,
      });
    return rememberCard(card);
  }
  async function readOwnPresence() {
    return rememberCard(await lifecycle.readPresence(deviceId, { fresh: true }));
  }
  // Fresh deactivation check before upload: read-only (one scoped
  // revision stat when the card is unchanged), never a heartbeat
  // write on the upload critical path. A missing card is created
  // once. The result covers one sync window (see ACTIVE_WINDOW_MS).
  async function requireActive(action, { force = false } = {}) {
    if (!force && Date.now() - activeCheckedAt < ACTIVE_WINDOW_MS && presenceKnown && ownActive) return;
    let card = await readOwnPresence();
    if (!card) card = await syncPresence({ lastSyncAt: new Date().toISOString() });
    if (!card.active) {
      activeCheckedAt = 0;
      throw new Error(`This device is deactivated, so ${action} is blocked. Review with Pull, then explicitly reactivate this device before uploading. Your local edits are preserved.`);
    }
    activeCheckedAt = Date.now();
  }
  function transitionType(remote, finalPage, hadBaseBefore) {
    if (finalPage.deleted && remote && !remote.page.deleted) return 'delete';
    if (!finalPage.deleted && (remote?.page.deleted || (!remote && hadBaseBefore))) return 'restore';
    if (finalPage.deleted && !remote && !engine.isAbsent(finalPage.id) && !hadBaseBefore) return 'delete';
    return null;
  }
  async function appendPending() {
    const appended = [];
    const remaining = [];
    for (const pending of pendingOps) {
      const remote = await cloudPage(pending.pageId);
      const matches = pending.type === 'delete'
        ? !remote || remote.page.deleted
        : remote && !remote.page.deleted;
      if (!matches) { remaining.push(pending); continue; }
      const op = await lifecycle.appendOperation({
        type: pending.type, pageId: pending.pageId, deviceId,
      });
      appliedOp = Math.max(appliedOp, op.seq);
      appended.push(op);
    }
    pendingOps = remaining;
    return appended;
  }
  async function finish(remoteBefore, finalPage, hadBaseBefore) {
    const type = transitionType(remoteBefore, finalPage, hadBaseBefore);
    if (type && !pendingOps.some((op) => op.pageId === finalPage.id && op.type === type)) {
      pendingOps.push({ type, pageId: finalPage.id });
    }
    let appended = [];
    let warning = '';
    try { appended = await appendPending(); } catch (error) {
      warning = `Page synced, but the delete/restore log append will retry: ${error.message}`;
    }
    // Watermark accounting is awaited after a delete/restore
    // transition. An ordinary page edit writes no presence at
    // all: the old deferred heartbeat changed the card revision
    // after the UI had persisted the session, so the next reload
    // held a stale card and paid a full presence read before
    // upload. lastSyncAt updates only when a presence write is
    // already required (watermark, name, active state).
    if (type || appended.length || warning) {
      await syncPresence({ acknowledgeWatermark: true });
    }
    return { appended, warning };
  }

  async function pullInner() {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    const timings = { layoutMs: 0, pendingMs: 0, presenceMs: 0, indexMs: 0, fetchMs: 0, watermarkMs: 0 };
    let phase = performance.now();
    await store.ensureLayout();
    timings.layoutMs = Math.round(performance.now() - phase);

    let appended = [];
    if (pendingOps.length) {
      phase = performance.now();
      appended = await appendPending().catch(() => []);
      timings.pendingMs = Math.round(performance.now() - phase);
    }

    const result = await engine.pull();
    timings.indexMs = result.timings?.indexMs ?? 0;
    timings.fetchMs = result.timings?.fetchMs ?? 0;

    // Request budget: warm no-change Pull is one scoped
    // pages-index request; an ordinary remote edit is index +
    // changed page content only. Operation watermark and presence
    // work return only on a delete/restore/newly-absent signal, a
    // first/unknown device, or an actual device-name change. A
    // held edit never acknowledges the watermark, and no
    // heartbeat timestamp write blocks synced content.
    const lifecycleNeeded = result.operationReview?.needed === true;
    const requestedName = deviceName();
    const nameChanged = presenceKnown && requestedName
      && requestedName !== 'Unnamed device' && ownName && requestedName !== ownName;
    if (!result.held.length && lifecycleNeeded) {
      phase = performance.now();
      await syncPresence({ acknowledgeWatermark: true });
      timings.watermarkMs = Math.round(performance.now() - phase);
    } else if (!presenceKnown) {
      phase = performance.now();
      const card = await readOwnPresence().catch(() => null);
      if (!card) await syncPresence({ lastSyncAt: new Date().toISOString() });
      else if (requestedName && requestedName !== 'Unnamed device' && card.name !== requestedName) {
        await syncPresence();
      }
      timings.presenceMs = Math.round(performance.now() - phase);
    } else if (nameChanged) {
      phase = performance.now();
      await syncPresence();
      timings.presenceMs = Math.round(performance.now() - phase);
    }

    heldIds = new Set(result.held);
    pullIndex = new Map((result.index ?? []).map((entry) => [entry.id, entry.rev]));
    return {
      ...result,
      appended,
      durationMs: Math.round(performance.now() - started),
      timings,
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownActive,
      ownName,
    };
  }

  async function pushPageInner(page) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
    engine.setLocal(page);
    let phase = performance.now();
    await store.ensureLayout();
    timings.layoutMs = Math.round(performance.now() - phase);
    // Fresh presence/deactivation check and cloud review read are
    // independent; run them in parallel. Upload still waits for
    // both, so a deactivated device never uploads.
    const timed = async (key, action) => {
      const at = performance.now();
      try { return await action(); } finally {
        timings[key] = Math.round(performance.now() - at);
      }
    };
    // Request budget for a small edit: reuse the just-completed
    // Pull index when its revision still equals the exact base
    // (or the page is brand-new and absent from the index). The
    // conditional PUT (If-Match) guards any writer landing after
    // the index; a mismatch re-reviews fresh and merges/conflicts.
    // A changed index revision (held/returning) still pays the
    // full review read, because merge needs the remote text.
    const basePage = engine.basePage(page.id);
    const baseRev = engine.baseRev(page.id);
    let reviewedEntry;
    let reviewReason;
    if (pullIndex && basePage && pullIndex.get(page.id) === baseRev) {
      reviewedEntry = { text: serializePage(basePage), rev: baseRev };
      reviewReason = 'pull-index-reused';
    } else if (pullIndex && !basePage && !engine.isAbsent(page.id) && !pullIndex.has(page.id)) {
      reviewedEntry = null;
      reviewReason = 'pull-index-absent-new-page';
    } else {
      reviewReason = 'fresh-review-read';
    }
    const [, remoteEntry] = await Promise.all([
      timed('activeMs', () => requireActive('Push')),
      timed('reviewMs', async () => (reviewReason === 'fresh-review-read'
        ? store.read(pagePath(page.id))
        : reviewedEntry)),
    ]);
    const hadBaseBefore = Boolean(basePage);
    phase = performance.now();
    const result = await engine.push(page, { reviewedEntry: remoteEntry });
    timings.writeMs = Math.round(performance.now() - phase);
    heldIds.delete(page.id);
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return {
        ...result, durationMs: Math.round(performance.now() - started), timings,
        requests: requestDelta(requestsBefore), appliedOp, ownName, reviewReason,
      };
    }
    conflicts.delete(page.id);
    const finalPage = result.page ?? page;
    phase = performance.now();
    const { appended, warning } = await finish(result.remoteBefore ?? null, finalPage, hadBaseBefore);
    timings.finishMs = Math.round(performance.now() - phase);
    return {
      ...result,
      page: finalPage,
      appended,
      warning,
      durationMs: Math.round(performance.now() - started),
      timings,
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownName,
      reviewReason,
    };
  }

  async function pushDirty() {
    const dirty = engine.listLocal()
      .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page));
    const results = [];
    for (const page of dirty) {
      // Created and deleted before ever syncing: nothing exists in
      // the cloud to delete, so no marker or operation is uploaded.
      if (page.deleted && !engine.basePage(page.id) && !engine.isAbsent(page.id)) {
        engine.markAbsent(page);
        heldIds.delete(page.id);
        continue;
      }
      results.push(await pushPage(page));
    }
    return results;
  }

  // One measured sync: Pull then Push of dirty pages. Diagnostics
  // account for the whole total (pull + push + other), with request
  // counts per phase, so no seconds are unexplained.
  async function syncAllInner() {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    // Overlap the fresh active check with the Pull index request
    // when an upload is already pending: one round trip, not two
    // serial phases. No dirty page = no active check at all, so
    // warm no-change sync stays exactly one scoped index request.
    const dirtyBefore = engine.listLocal()
      .some((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page));
    const activeStarted = performance.now();
    let activeMs = 0;
    const activePromise = dirtyBefore
      ? requireActive('Push', { force: true })
        .then(() => null, (error) => error)
        .finally(() => { activeMs = Math.round(performance.now() - activeStarted); })
      : null;
    const pullResult = await pull();
    if (activePromise) {
      const activeError = await activePromise;
      if (activeError instanceof Error) throw activeError;
    }
    // Phase 1 ends when both the Pull index and the overlapped
    // fresh active guard finish. The guard wait beyond Pull is
    // named activeWaitMs, never unexplained other time.
    const phase1Ms = Math.round(performance.now() - started);
    const activeWaitMs = Math.max(0, phase1Ms - pullResult.durationMs);
    const pushStarted = performance.now();
    const pushes = await pushDirty();
    const pushMs = Math.round(performance.now() - pushStarted);
    const otherMs = Math.max(0, Math.round(performance.now() - started) - phase1Ms - pushMs);
    const totalMs = phase1Ms + pushMs + otherMs;
    const conflictResults = pushes.filter((result) => result.status === 'conflict');
    return {
      pull: pullResult,
      pushes,
      pushed: pushes.length - conflictResults.length,
      conflicts: conflictResults,
      held: [...heldIds],
      durationMs: totalMs,
      timings: {
        pullMs: pullResult.durationMs,
        activeMs,
        activeWaitMs,
        phase1Ms,
        pushMs,
        otherMs,
        totalMs,
      },
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownName,
    };
  }

  async function resolvePageInner(page) {
    const conflict = conflicts.get(page.id);
    if (!conflict) throw new Error('No conflict is waiting for this page.');
    const started = performance.now();
    engine.setLocal(page);
    await store.ensureLayout();
    const [, remoteBefore] = await Promise.all([
      requireActive('final-version upload'),
      cloudPage(page.id),
    ]);
    const hadBaseBefore = Boolean(engine.basePage(page.id));
    const result = await engine.resolveWith(page, conflict.remoteRev);
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return { ...result, durationMs: Math.round(performance.now() - started), appliedOp };
    }
    conflicts.delete(page.id);
    heldIds.delete(page.id);
    const { appended, warning } = await finish(remoteBefore, page, hadBaseBefore);
    return {
      ...result, page, appended, warning,
      durationMs: Math.round(performance.now() - started), appliedOp,
    };
  }

  async function refreshDevicesInner() {
    await store.ensureLayout();
    await syncPresence();
    const [cards, operations, snapshots] = await Promise.all([
      lifecycle.readPresenceCards(),
      lifecycle.readOperations(),
      lifecycle.readSnapshots(),
    ]);
    const own = cards.find((card) => card.deviceId === deviceId);
    if (own) rememberCard(own);
    return { cards, operations, snapshots, appliedOp, ownActive, ownName };
  }

  const pull = () => measured('pull', pullInner);
  const pushPage = (page) => measured('push', () => pushPageInner(page));
  const syncAll = () => measured('sync', syncAllInner);
  const resolvePage = (page) => measured('resolve', () => resolvePageInner(page));
  const refreshDevices = () => measured('refresh-devices', refreshDevicesInner);

  return {
    engine,
    lifecycle,
    pull,
    syncAll,
    pushPage,
    pushDirty,
    resolvePage,
    refreshDevices,
    flushHeartbeat: () => Promise.resolve(), // ordinary edits write no heartbeat
    createLocalPage: ({ id, title = '', lines = [] }) => {
      const page = createPage({ id, title, lines });
      engine.setLocal(page);
      return page;
    },
    setLocal: (page) => engine.setLocal(page),
    getLocal: (id) => engine.getLocal(id),
    listLocal: () => engine.listLocal(),
    isDirty: (page) => engine.isDirty(page.id, page),
    conflictFor: (id) => conflicts.get(id) ?? null,
    heldFor: (id) => heldIds.has(id),
    reviewState: () => ({
      conflicts: [...conflicts.keys()],
      held: [...heldIds],
      dirty: engine.listLocal()
        .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page))
        .map((page) => page.id),
    }),
    conflicts: () => [...conflicts.values()],
    exportState: () => ({
      engine: engine.exportState(),
      appliedOp,
      ownActive,
      ownName,
      presenceKnown,
      pendingOps,
      conflicts: [...conflicts.entries()],
      held: [...heldIds],
      ownCard,
    }),
    importState: (state) => {
      engine.importState(state?.engine);
      appliedOp = Number.isInteger(state?.appliedOp) ? state.appliedOp : 0;
      ownActive = state?.ownActive !== false;
      ownName = typeof state?.ownName === 'string' ? state.ownName : '';
      presenceKnown = state?.presenceKnown === true;
      pendingOps = Array.isArray(state?.pendingOps) ? state.pendingOps : [];
      conflicts = new Map(state?.conflicts ?? []);
      heldIds = new Set(state?.held ?? []);
      ownCard = state?.ownCard?.rev ? state.ownCard : null;
      if (ownCard) lifecycle.seedPresence?.(ownCard);
    },
    status: () => ({ appliedOp, ownActive, ownName, presenceKnown, pendingOps: [...pendingOps], held: [...heldIds] }),
  };
}
