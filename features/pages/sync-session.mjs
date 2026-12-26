// PIXIE features/pages: daily multi-page sync session.
// Local-first over the proven sync engine and lifecycle. Normal
// sync is scoped: delta Pull of the known pages/ index, changed
// pages only, presence checked fresh before upload, delete/restore
// operations appended only for real transitions, and device-list or
// snapshot work kept off the page-edit critical path. Conflicts are
// returned explicitly; nothing is silently overwritten or revived.
// Tag definitions (tags/ scope) refresh only explicitly or when
// a page references an unknown tag id; see features/tags.
import { createPage, normalizePage, pagePath, parsePage, serializePage } from '../../core/page.mjs';
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { analyzePageTree } from '../../core/page-tree.mjs';
import { createTagSession } from '../tags/tag-session.mjs';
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
  let pullHeldEntries = new Map(); // exact remote entries Pull already fetched
  let ownCard = null; // persisted own presence card (rev seeds fresh stat)
  let activeCheckedAt = 0; // fresh active check validity window start
  let presenceEnsurePromise = null; // one first-registration, never a race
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

  function candidatePages(proposed = null) {
    const pages = new Map(engine.listLocal().map((page) => [page.id, page]));
    // Pull already fetched exact held remote revisions. Overlay
    // them so a concurrent parent move is judged against cloud
    // state, not this device's stale copy, with no extra request.
    for (const [id, entry] of pullHeldEntries) pages.set(id, entry.page);
    if (proposed) pages.set(proposed.id, normalizePage(proposed));
    return [...pages.values()];
  }
  function relationIssues(proposed = null) {
    return analyzePageTree(candidatePages(proposed)).issues;
  }
  function blockingRelationIssues(page) {
    const proposed = normalizePage(page);
    if (proposed.deleted) return [];
    const base = engine.basePage(proposed.id);
    // Editing content on an already-orphaned/cyclic page does not
    // worsen the relation and must not be trapped. A new/changed
    // parent link is judged before upload.
    if (base && base.parentId === proposed.parentId) return [];
    return relationIssues(proposed).filter((issue) =>
      issue.pageId === proposed.id || issue.pageIds?.includes(proposed.id));
  }
  function relationConflict(page, issues) {
    const base = engine.basePage(page.id);
    return {
      status: 'conflict',
      reviewed: true,
      reason: issues[0].type,
      relationIssues: issues,
      conflicts: issues.map((issue) => ({ line: -1, reason: issue.type, ...issue })),
      local: normalizePage(page),
      remote: base,
      remoteRev: engine.baseRev(page.id),
    };
  }

  async function cloudPage(id) {
    const entry = store.readContent
      ? await store.readContent(pagePath(id), { reason: 'page-review' })
      : await store.read(pagePath(id), { reason: 'page-review' });
    return entry ? { page: parsePage(entry.text), rev: entry.rev } : null;
  }
  async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false, fresh = false, knownExisting = undefined } = {}) {
    const card = acknowledgeWatermark
      ? await lifecycle.acknowledgeOperationWatermark({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      })
      : await lifecycle.upsertPresence({
        deviceId, name: deviceName(), appliedOp, lastSyncAt, fresh, knownExisting,
      });
    return rememberCard(card);
  }
  async function readOwnPresence() {
    return rememberCard(await lifecycle.readPresence(deviceId, { fresh: true }));
  }
  async function ensureOwnPresence() {
    if (presenceKnown) return ownCard;
    if (!presenceEnsurePromise) {
      presenceEnsurePromise = (async () => {
        const card = await readOwnPresence();
        if (!card) {
          return syncPresence({
            lastSyncAt: new Date().toISOString(), knownExisting: null,
          });
        }
        const requestedName = deviceName();
        if (requestedName && requestedName !== 'Unnamed device' && card.name !== requestedName) {
          return syncPresence({ knownExisting: card });
        }
        return card;
      })().finally(() => { presenceEnsurePromise = null; });
    }
    return presenceEnsurePromise;
  }
  // Fresh deactivation check before upload: read-only (one scoped
  // revision stat when the card is unchanged), never a heartbeat
  // write on the upload critical path. A missing card is created
  // once. The result covers one sync window (see ACTIVE_WINDOW_MS).
  async function requireActive(action, { force = false } = {}) {
    if (!force && Date.now() - activeCheckedAt < ACTIVE_WINDOW_MS && presenceKnown && ownActive) return;
    let card = presenceKnown ? await readOwnPresence() : await ensureOwnPresence();
    if (!card) card = await syncPresence({ lastSyncAt: new Date().toISOString(), knownExisting: null });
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
  async function appendPending(knownFinalPage = null) {
    const appended = [];
    const remaining = [];
    for (const pending of pendingOps) {
      // A transition whose conditional page write just succeeded is
      // already proven; re-reading that same page before appending
      // its operation is redundant. Older pending operations still
      // verify current cloud state before they are recorded.
      const known = knownFinalPage?.id === pending.pageId;
      const remote = known ? { page: knownFinalPage } : await cloudPage(pending.pageId);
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
  async function finish(remoteBefore, finalPage, hadBaseBefore, { acknowledgeWatermark = false } = {}) {
    const type = transitionType(remoteBefore, finalPage, hadBaseBefore);
    if (type && !pendingOps.some((op) => op.pageId === finalPage.id && op.type === type)) {
      pendingOps.push({ type, pageId: finalPage.id });
    }
    let appended = [];
    let warning = '';
    try { appended = await appendPending(finalPage); } catch (error) {
      warning = `Page synced, but the delete/restore log append will retry: ${error.message}`;
    }
    // Watermark accounting is awaited after a delete/restore
    // transition. An ordinary page edit writes no presence at
    // all: the old deferred heartbeat changed the card revision
    // after the UI had persisted the session, so the next reload
    // held a stale card and paid a full presence read before
    // upload. lastSyncAt updates only when a presence write is
    // already required (watermark, name, active state).
    // Presence acknowledgement of our own just-appended
    // operation is accounting, not safety: deferring it keeps
    // one serial Graph write off the delete/restore critical
    // path. Cleanup stays safe in the conservative direction
    // (this device looks lagging until its next Pull lifecycle
    // acknowledgement or a devices refresh, which acknowledges
    // a known appliedOp before any cleanup decision).
    const ownAppendDeferred = appended.length && !warning;
    if (!ownAppendDeferred && (type || warning || acknowledgeWatermark
        || (finalPage.deleted && (!remoteBefore || remoteBefore.page.deleted)))) {
      // Accepting an already-recorded delete appends no duplicate
      // operation, but this device must still acknowledge the
      // existing watermark so cleanup accounting can advance.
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
      await ensureOwnPresence();
      timings.presenceMs = Math.round(performance.now() - phase);
    } else if (nameChanged) {
      phase = performance.now();
      await syncPresence();
      timings.presenceMs = Math.round(performance.now() - phase);
    }

    heldIds = new Set(result.held);
    pullIndex = new Map((result.index ?? []).map((entry) => [entry.id, entry.rev]));
    pullHeldEntries = new Map(Object.entries(result.heldEntries ?? {}));
    return {
      ...result,
      appended,
      durationMs: Math.round(performance.now() - started),
      timings,
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownActive,
      ownName,
      tagHeld: tagSession.heldIssues(),
      tagUnknownIds: tagSession.unknownIds(),
    };
  }

  async function pushPageInner(page) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    const timings = { layoutMs: 0, activeMs: 0, reviewMs: 0, writeMs: 0, finishMs: 0 };
    engine.setLocal(page);
    const relationBlock = blockingRelationIssues(page);
    if (relationBlock.length) {
      const result = relationConflict(page, relationBlock);
      conflicts.set(page.id, result);
      heldIds.add(page.id);
      return {
        ...result, durationMs: Math.round(performance.now() - started), timings,
        requests: requestDelta(requestsBefore), appliedOp, ownName,
        reviewReason: 'relation-guard',
      };
    }
    // Newly assigning a definition this device knows is deleted
    // is held before upload with the assignment preserved in the
    // local page; restore the tag or unassign it, then sync. A
    // pre-existing assignment never traps editing (concurrent
    // assign-versus-delete surfaces as a held issue instead).
    const deletedTagIds = page.deleted ? []
      : tagSession.newlyAssignedDeletedIds(page, engine.basePage(page.id));
    if (deletedTagIds.length) {
      const result = {
        status: 'conflict', reviewed: true, reason: 'tag-deleted',
        conflicts: deletedTagIds.map((tagId) => ({
          line: -1, reason: 'tag-deleted-assigned', tagId, pageIds: [page.id],
        })),
        local: normalizePage(page),
        remote: engine.basePage(page.id),
        remoteRev: engine.baseRev(page.id),
      };
      conflicts.set(page.id, result);
      heldIds.add(page.id);
      return {
        ...result, durationMs: Math.round(performance.now() - started), timings,
        requests: requestDelta(requestsBefore), appliedOp, ownName,
        reviewReason: 'tag-guard',
      };
    }
    // A delete/restore transition will append a numbered
    // operation in finish. Warm the sequence allocation cache in
    // parallel with the active check, review, and page write, so
    // a cold sequence (trash index + sequence content) does not
    // serialize inside finish after the page already synced.
    // Warming only reads; allocation still happens after the
    // conditional page write proves the transition.
    const baseDeleted = engine.basePage(page.id)?.deleted === true;
    const transitionLikely = Boolean(page.deleted) !== baseDeleted
      || (page.deleted && !engine.basePage(page.id) && !engine.isAbsent(page.id));
    const warmSequence = transitionLikely
      ? lifecycle.warmSequenceCache().catch(() => null)
      : null;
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
    } else if (pullHeldEntries.has(page.id)
        && pullHeldEntries.get(page.id).rev === pullIndex?.get(page.id)) {
      // Pull already fetched this exact remote revision for the
      // held edit. Re-reading it before merge/conflict detection is
      // redundant; the conditional merged PUT still guards a writer
      // landing after Pull and falls back to fresh review on 412.
      const held = pullHeldEntries.get(page.id);
      reviewedEntry = { text: serializePage(held.page), rev: held.rev };
      reviewReason = 'pull-held-entry-reused';
    } else {
      reviewReason = 'fresh-review-read';
    }
    const [, remoteEntry] = await Promise.all([
      timed('activeMs', () => requireActive('Push')),
      timed('reviewMs', async () => (reviewReason === 'fresh-review-read'
        ? (store.readContent
          ? store.readContent(pagePath(page.id), { reason: 'page-review' })
          : store.read(pagePath(page.id), { reason: 'page-review' }))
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
    // The conditional write just proved the new cloud revision.
    // Record it in the Pull index so the next explicit Push of
    // this page (for example Restore right after Delete) reuses
    // it instead of paying a fresh review read for a revision
    // this device itself just wrote.
    if (result.rev) {
      if (!pullIndex) pullIndex = new Map();
      pullIndex.set(page.id, result.rev);
    }
    const finalPage = result.page ?? page;
    if (warmSequence) await warmSequence;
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
    const localById = new Map(engine.listLocal().map((page) => [page.id, page]));
    const depth = (page, seen = new Set()) => {
      if (!page.parentId || seen.has(page.id) || !localById.has(page.parentId)) return 0;
      seen.add(page.id);
      return 1 + depth(localById.get(page.parentId), seen);
    };
    // Parents upload before children in the same sync, so a new
    // child never points at a parent that is still only local.
    const dirty = engine.listLocal()
      .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page))
      .sort((a, b) => depth(a) - depth(b) || a.order - b.order || a.id.localeCompare(b.id));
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
    // Tag definitions are not part of normal sync. Only a page
    // referencing a tag id this device has never seen earns one
    // scoped tags refresh (tags-index + changed definitions);
    // known definitions and proved-absent ids cost nothing, so
    // warm no-change sync stays exactly one pages-index request.
    // A refresh failure never fails the page sync that already
    // landed: it is named in the result and retried next sync.
    let tagRefresh = null;
    let tagRefreshWarning = '';
    const tagStarted = performance.now();
    try {
      // Only ids referenced by pages fetched in this Pull (or
      // held remote revisions) trigger the refresh. An unknown
      // id this device authored itself never taxes its Push or
      // a later unrelated sync; it stays visible until explicit
      // refresh, while the receiving device refreshes on Pull.
      const fetchedReferencedIds = [
        ...(pullResult.pulled ?? []).map((id) => engine.getLocal(id)),
        ...Object.values(pullResult.heldEntries ?? {}).map((entry) => entry.page),
      ].filter((page) => page && !page.deleted).flatMap((page) => page.tags);
      tagRefresh = await tagSession.refreshForUnknown(fetchedReferencedIds);
    } catch (error) {
      tagRefreshWarning = `Tag definitions could not refresh: ${error.message}`;
    }
    // Phase 1 ends when both the Pull index and the overlapped
    // fresh active guard finish. The guard wait beyond Pull is
    // named activeWaitMs, never unexplained other time.
    const tagRefreshMs = tagRefresh || tagRefreshWarning
      ? Math.round(performance.now() - tagStarted) : 0;
    const phase1Ms = Math.round(performance.now() - started);
    const activeWaitMs = Math.max(0, phase1Ms - pullResult.durationMs - tagRefreshMs);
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
        tagRefreshMs,
        phase1Ms,
        pushMs,
        otherMs,
        totalMs,
      },
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownName,
      tagRefresh,
      tagRefreshWarning,
      tagHeld: tagSession.heldIssues(),
      tagUnknownIds: tagSession.unknownIds(),
    };
  }

  async function resolvePageInner(page) {
    const conflict = conflicts.get(page.id);
    if (!conflict) throw new Error('No conflict is waiting for this page.');
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    engine.setLocal(page);
    const relationBlock = blockingRelationIssues(page);
    if (relationBlock.length) {
      const result = relationConflict(page, relationBlock);
      conflicts.set(page.id, result);
      heldIds.add(page.id);
      return {
        ...result, durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore), appliedOp,
      };
    }
    await store.ensureLayout();
    const [, remoteBefore] = await Promise.all([
      requireActive('final-version upload'),
      // Conflict detection already reviewed the exact remote
      // revision (or reviewed absence). The conditional resolve
      // PUT guards any later writer, so re-reading is redundant.
      conflict.remote ? { page: conflict.remote, rev: conflict.remoteRev } : null,
    ]);
    const hadBaseBefore = Boolean(engine.basePage(page.id));
    const result = await engine.resolveWith(page, conflict.remoteRev);
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return {
        ...result, durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore), appliedOp,
      };
    }
    conflicts.delete(page.id);
    heldIds.delete(page.id);
    const { appended, warning } = await finish(remoteBefore, page, hadBaseBefore, {
      acknowledgeWatermark: conflict.conflicts?.some(
        (item) => item.reason === 'delete-vs-edit',
      ) || conflict.reason === 'remote-deleted',
    });
    if (result.rev) {
      if (!pullIndex) pullIndex = new Map();
      pullIndex.set(page.id, result.rev);
    }
    return {
      ...result, page, appended, warning,
      durationMs: Math.round(performance.now() - started),
      requests: requestDelta(requestsBefore), appliedOp,
    };
  }

  async function refreshDevicesInner() {
    await store.ensureLayout();
    const [cards, operations, snapshots] = await Promise.all([
      lifecycle.readPresenceCards(),
      lifecycle.readOperations(),
      lifecycle.readSnapshots(),
    ]);
    let own = cards.find((card) => card.deviceId === deviceId) ?? null;
    if (own) rememberCard(own);
    const requestedName = deviceName();
    const nameMismatch = own && requestedName && requestedName !== 'Unnamed device'
      && own.name !== requestedName;
    if (!own || nameMismatch || appliedOp > (own?.appliedOp ?? 0)) {
      own = await syncPresence({
        lastSyncAt: own ? null : new Date().toISOString(), knownExisting: own,
      });
      const index = cards.findIndex((card) => card.deviceId === deviceId);
      if (index >= 0) cards[index] = own; else cards.push(own);
    }
    return { cards, operations, snapshots, appliedOp, ownActive, ownName };
  }

  // Tag definitions live in their own session over the tags/
  // scope. It shares this session's measured ledger, active
  // guard, and page Pull/Push, so every tag operation reports
  // the same explicit budget evidence as a page sync.
  const tagSession = createTagSession({
    store,
    listPages: () => engine.listLocal(),
    pushPage: (page) => pushPage(page),
    pullPages: () => pull(),
    requireActive: (action) => requireActive(action),
    measured,
    requestSnapshot,
    requestDelta,
  });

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
    createLocalPage: ({ id, title = '', lines = [], tags = [], date = null, icon = null, color = null, parentId = null, order = 0, tabId = null, links = [], taskDone = false, reminderAt = null, repeat = null }) => {
      const page = createPage({ id, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat });
      engine.setLocal(page);
      return page;
    },
    setLocal: (page) => engine.setLocal(normalizePage(page)),
    getLocal: (id) => engine.getLocal(id),
    listLocal: () => engine.listLocal(),
    isDirty: (page) => engine.isDirty(page.id, page),
    conflictFor: (id) => conflicts.get(id) ?? null,
    relationIssues: () => relationIssues(),
    tags: tagSession,
    listTags: () => tagSession.list(),
    tagHeldIssues: () => tagSession.heldIssues(),
    tagUnknownIds: () => tagSession.unknownIds(),
    heldFor: (id) => heldIds.has(id),
    reviewState: () => ({
      conflicts: [...conflicts.keys()],
      held: [...heldIds],
      dirty: engine.listLocal()
        .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page))
        .map((page) => page.id),
      relationIssues: relationIssues(),
      tagHeld: tagSession.heldIssues(),
      tagUnknownIds: tagSession.unknownIds(),
      tagConflicts: tagSession.conflicts().map((conflict) => conflict.id),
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
      sequence: lifecycle.exportSequence?.() ?? null,
      tags: tagSession.exportState(),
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
      lifecycle.seedSequence?.(state?.sequence);
      tagSession.importState(state?.tags);
    },
    status: () => ({ appliedOp, ownActive, ownName, presenceKnown, pendingOps: [...pendingOps], held: [...heldIds], relationIssues: relationIssues(), tagHeld: tagSession.heldIssues(), tagUnknownIds: tagSession.unknownIds() }),
  };
}
