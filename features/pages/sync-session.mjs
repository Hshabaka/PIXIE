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
import { createPage, normalizePage, pagePath, parsePage, serializePage } from '../../core/page.mjs';
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { mergePages } from '../../core/merge.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { analyzePageTree, deleteParentPlan } from '../../core/page-tree.mjs';
import { PROOF_PAGE_ID } from './page-library.mjs';

export function createSyncSession({
  store,
  deviceId,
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
  let appliedOp = 0;
  let ownActive = true;
  let ownName = '';
  let presenceKnown = false;
  let pendingOps = [];
  let conflicts = new Map();
  let heldIds = new Set();
  let pullIndex = null; // pageId -> rev from the latest scoped Pull index
  let pullIndexComplete = false; // true only for a full scoped pages index, not write-seeded entries
  let pullItemIds = new Map(); // pageId -> reviewed item id (conditional PUT guard is rev)
  let pullHeldEntries = new Map(); // exact remote entries Pull already fetched
  let ownCard = null; // persisted own presence card (rev seeds fresh stat)
  let activeCheckedAt = 0; // fresh active check validity window start
  let deferredWatermarkCheck = false; // clean fetched Pull owes one later check
  let sequenceRefreshNeeded = false; // fetched Pull may hide other-device ops; refresh before allocating
  let verifiedSnapshotSeq = null; // coverage proved by content readback this session
  let locallyAuthoredUnknownTagIds = new Set();
  let presenceEnsurePromise = null; // one first-registration, never a race
  let activeCheckPromise = null; // parallel pushes share one fresh stat
  let finishQueue = Promise.resolve(); // operation-record appends never race
  let presenceIdentityPromise = null; // own-card item id resolve overlapped with watermark
  let ackPromise = null; // background deferred-watermark acknowledgement
  let ownCardVerified = false; // persisted card rev trusted only after fresh check/write this session
  let presenceRefreshPromise = null;
  let ownAppendAckDebt = false; // own append in this sync earns background ack
  let tagRefreshPromise = null; // unknown-tag display refresh off page-sync path
  let queuedTagRefreshIds = new Set();
  let tagRefreshWarningState = '';
  let lastTagRefresh = null;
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
      ledger: (stats.graph?.ledger ?? []).map((entry, index) => ({
        ...entry, seq: entry.seq ?? index + 1,
      })),
      ledgerSeq: stats.graph?.ledgerSeq ?? stats.graph?.ledger?.length ?? 0,
      ledgerDropped: stats.graph?.ledgerDropped ?? 0,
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
    delta.ledger = after.ledger.filter((entry) => entry.seq > (before.ledgerSeq ?? 0));
    delta.ledgerTruncated = (after.ledgerDropped ?? 0) > (before.ledgerDropped ?? 0)
      && delta.ledger.length < (delta.graphRequests ?? 0);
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
        dirty: engine.dirtyIds(PROOF_PAGE_ID),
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
  function rememberCard(card, verified = false) {
    if (!card) return card;
    if (card.rev) ownCard = card;
    if (verified) ownCardVerified = true;
    ownActive = card.active;
    ownName = card.name && card.name !== deviceId ? card.name : ownName;
    presenceKnown = true;
    appliedOp = Math.max(appliedOp, card.appliedOp);
    return card;
  }

  function dirtyPageIds() {
    return engine.dirtyIds(PROOF_PAGE_ID);
  }
  // Local appliedOp ahead of the persisted own presence card is
  // itself acknowledgement debt, even when the flag was never set
  // (own delete/restore appends defer their presence write; live
  // mobile reached local op 27 while its card stayed at 22 and
  // clean syncs paid one pages-index with no ack). Deriving the
  // debt from that gap repairs already-persisted state on reload.
  function acknowledgementDebt() {
    return deferredWatermarkCheck
      || (ownCard !== null && appliedOp > (ownCard.appliedOp ?? 0));
  }
  function cleanForAcknowledgement(held = heldIds) {
    return !pendingOps.length && !held.length && !conflicts.size
      && !dirtyPageIds().length
      && !tagSession.heldIssues().length && !tagSession.conflicts().length;
  }
  // A persisted own card from before item-id persistence has no
  // id, so its acknowledgement write would pay a serial
  // presence-resolve-index after the watermark check (live mobile
  // ack 5025ms/6). Start that one scoped devices index in
  // parallel with the watermark/page fetches instead; only an
  // exact revision match seeds the id.
  function startPresenceIdentity() {
    if (!ownCard || ownCard.id || presenceIdentityPromise || !ownCardVerified) return; // unverified card refresh seeds id too
    presenceIdentityPromise = lifecycle.resolvePresenceIdentity(deviceId, ownCard.rev)
      .then((resolved) => {
        if (resolved?.id && ownCard && resolved.rev === ownCard.rev) {
          ownCard = { ...ownCard, id: resolved.id };
        }
      }, () => {})
      .finally(() => { presenceIdentityPromise = null; });
  }
  // A persisted own-card revision can be stale after reload (a
  // background ack or another tab wrote presence after the last
  // persist). Live ack Pull paid a serial presence PUT 412, stat,
  // content refresh, and second PUT (3769ms/8). Refresh the card
  // once, overlapped with the watermark/page fetches, before the
  // first acknowledgement write of the session; once verified or
  // written here, later acks pay no stat. Deactivation found by
  // the refresh blocks the ack instead of reactivating.
  function startPresenceRefresh() {
    if (ownCardVerified || presenceRefreshPromise || !ownCard) return presenceRefreshPromise;
    presenceRefreshPromise = readOwnPresence()
      .then((card) => ({ card }), (error) => ({ error }))
      .finally(() => { presenceRefreshPromise = null; });
    return presenceRefreshPromise;
  }
  function rememberLocallyAuthoredUnknownTags() {
    // An unknown id this device added locally must not tax its
    // Push or later syncs merely because the page then became a
    // synced base page. Remote/base references not authored here
    // still earn exactly one scoped definition refresh.
    for (const page of engine.listLocal()) {
      if (page.deleted) continue;
      const baseTags = new Set(engine.basePage(page.id)?.tags ?? []);
      for (const id of page.tags ?? []) {
        if (!baseTags.has(id) && !tagSession.get(id)) {
          locallyAuthoredUnknownTagIds.add(id);
        }
      }
    }
    const referenced = new Set([
      ...engine.listLocal().flatMap((page) => page.tags ?? []),
      ...engine.listBase().flatMap((page) => page.tags ?? []),
    ]);
    for (const id of [...locallyAuthoredUnknownTagIds]) {
      if (!referenced.has(id) || tagSession.get(id)) {
        locallyAuthoredUnknownTagIds.delete(id);
      }
    }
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
  async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false, knownWatermark = null, fresh = false, knownExisting = undefined } = {}) {
    const card = knownWatermark !== null
      ? await lifecycle.acknowledgeKnownWatermark({
        deviceId, name: deviceName(), appliedOp,
        watermark: knownWatermark, knownExisting,
      })
      : acknowledgeWatermark
      ? await lifecycle.acknowledgeOperationWatermark({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      })
      : await lifecycle.upsertPresence({
        deviceId, name: deviceName(), appliedOp, lastSyncAt, fresh, knownExisting,
      });
    return rememberCard(card, !knownExisting || card.rev !== knownExisting.rev);
  }
  // Deferred-watermark acknowledgement off the ordinary-edit
  // critical path. Live ordinary edit with ack debt paid
  // 2576ms/6 Graph: trash-index read in Pull, the same trash-index
  // again post-push, then a serial presence write. The debt is
  // accounting only and cleanup stays guarded until the ack
  // lands, so it can finish in the background: the edit sync
  // itself returns at the ordinary 3-request budget (active stat,
  // pages index, page PUT). Safety is unchanged: cleanliness is
  // re-checked immediately before the presence write, a new edit
  // or held/conflict/pending work skips the ack and keeps the
  // debt, failure keeps the debt for the next clean sync, and an
  // app close before it lands simply repays the persisted debt
  // later. One ack at a time; a later clean Pull awaits the
  // in-flight ack instead of reading trash/ a second time.
  // Background work runs through the injected guard: the account
  // gate is rechecked inside the cross-tab operation lock, so a
  // background ack/tag refresh can never escape quarantine or
  // overlap another tab's sync/mirror/resolution. Coalesced
  // (foreground work in this tab, or the slot busy) retries
  // after a short delay with the debt/pending marker intact;
  // a gate refusal (quarantine, unknown identity, storage
  // failure) stops retrying until the next foreground sync,
  // which re-proves the account before scheduling again.
  function runBackgroundGuarded(action) {
    return backgroundGuard(action);
  }
  let ackRetries = 0;
  function scheduleBackgroundAck() {
    if (ackPromise || !acknowledgementDebt()) return ackPromise;
    ackPromise = (async () => {
      // Start after the scheduling sync has returned and taken
      // its ledger snapshot, so background requests are never
      // attributed to the ordinary edit sync they follow.
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      let guarded;
      try {
        guarded = await runBackgroundGuarded(async () => {
          if (!cleanForAcknowledgement()) return { checked: false, skipped: true };
          startPresenceIdentity();
          const refreshPromise = startPresenceRefresh();
          const watermark = await lifecycle.readOperationWatermark();
          const refreshed = refreshPromise ? await refreshPromise : null;
          if (refreshed?.error) throw refreshed.error;
          if (!ownActive) return { checked: false, skipped: true, watermark, deactivated: true };
          if (!acknowledgementDebt()) {
            return { checked: true, watermark, advanced: false };
          }
          if (!cleanForAcknowledgement()) {
            return { checked: false, skipped: true, watermark };
          }
          const beforeAppliedOp = appliedOp;
          if (presenceIdentityPromise) await presenceIdentityPromise;
          if (!cleanForAcknowledgement()) {
            return { checked: false, skipped: true, watermark };
          }
          await syncPresence({
            knownWatermark: watermark,
            knownExisting: ownCard ?? undefined,
          });
          deferredWatermarkCheck = false;
          sequenceRefreshNeeded = false;
          return { checked: true, watermark, advanced: appliedOp > beforeAppliedOp };
        });
      } catch (error) {
        // Gate refusal or ack failure: debt stays for a later
        // clean foreground sync; no background retry loop.
        ackRetries = 0;
        return { checked: false, failed: true, blocked: true, warning: error.message };
      }
      if (guarded.status === 'coalesced') {
        if (ackRetries < backgroundMaxRetries && acknowledgementDebt()) {
          ackRetries += 1;
          setTimeout(() => { scheduleBackgroundAck(); }, backgroundRetryMs);
        } else {
          ackRetries = 0;
        }
        return { checked: false, skipped: true, coalesced: true };
      }
      ackRetries = 0;
      return guarded.value;
    })().finally(() => {
      ackPromise = null;
      onBackgroundSettled('ack');
    });
    return ackPromise;
  }
  // Live mobile remote tag/date Pull paid 3358ms/4 Graph because
  // tags-index + tag content ran serially after the page fetch.
  // The assignment itself is already in the fetched page file, so
  // only the definition label is missing. Refresh it in the
  // background: page sync returns at the ordinary remote-edit
  // budget (pages-index + page content), the unknown id stays
  // visible/preserved meanwhile, failure keeps pendingUnknown for
  // the next sync, and the UI persists/re-renders on settle.
  let tagRetries = 0;
  function scheduleBackgroundTagRefresh(referencedIds) {
    const pending = tagSession.noteUnknown(referencedIds);
    if (!pending.length) return null;
    for (const id of pending) queuedTagRefreshIds.add(id);
    if (tagRefreshPromise) return tagRefreshPromise;
    tagRefreshPromise = (async () => {
      // Start after the scheduling sync returns/takes its ledger
      // snapshot, so background requests are never attributed to
      // the page Pull they follow.
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      let guarded;
      try {
        guarded = await runBackgroundGuarded(async () => {
          let result = null;
          while (queuedTagRefreshIds.size) {
            const batch = [...queuedTagRefreshIds];
            queuedTagRefreshIds.clear();
            try {
              result = await tagSession.refreshForUnknown(batch);
              lastTagRefresh = result;
              tagRefreshWarningState = '';
            } catch (error) {
              tagRefreshWarningState =
                `Tag definitions could not refresh: ${error.message}`;
              result = { failed: true, warning: tagRefreshWarningState };
              break; // pendingUnknown stays for the next sync; no retry loop
            }
          }
          return result;
        });
      } catch (error) {
        // Gate refusal: definitions stay pending/preserved and
        // the warning names the pause; no retry until a
        // foreground sync re-proves the account.
        tagRetries = 0;
        tagRefreshWarningState =
          `Tag definitions could not refresh: ${error.message}`;
        return { failed: true, blocked: true, warning: tagRefreshWarningState };
      }
      if (guarded.status === 'coalesced') {
        // Queued ids stay queued for the retry; pendingUnknown
        // was never cleared, so nothing is lost if retries end.
        if (tagRetries < backgroundMaxRetries && queuedTagRefreshIds.size) {
          tagRetries += 1;
          const retryIds = [...queuedTagRefreshIds];
          setTimeout(() => { scheduleBackgroundTagRefresh(retryIds); }, backgroundRetryMs);
        } else {
          tagRetries = 0;
        }
        return { failed: false, coalesced: true };
      }
      tagRetries = 0;
      return guarded.value;
    })().finally(() => {
      tagRefreshPromise = null;
      onBackgroundSettled('tags');
    });
    return tagRefreshPromise;
  }
  async function readOwnPresence() {
    const card = rememberCard(await lifecycle.readPresence(deviceId, { fresh: true }), true);
    if (card?.active) activeCheckedAt = Date.now(); // fresh stat also covers next upload window
    return card;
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
    if (!activeCheckPromise) {
      activeCheckPromise = (async () => {
        let card = presenceKnown ? await readOwnPresence() : await ensureOwnPresence();
        if (!card) card = await syncPresence({ lastSyncAt: new Date().toISOString(), knownExisting: null });
        if (!card.active) {
          activeCheckedAt = 0;
          throw new Error(`This device is deactivated, so ${action} is blocked. Review with Pull, then explicitly reactivate this device before uploading. Your local edits are preserved.`);
        }
        activeCheckedAt = Date.now();
      })().finally(() => { activeCheckPromise = null; });
    }
    return activeCheckPromise;
  }
  function queueFinish(action) {
    const run = finishQueue.then(action, action);
    finishQueue = run.then(() => {}, () => {});
    return run;
  }
  function transitionType(remote, finalPage, hadBaseBefore) {
    if (finalPage.deleted && remote && !remote.page.deleted) return 'delete';
    if (!finalPage.deleted && (remote?.page.deleted || (!remote && hadBaseBefore))) return 'restore';
    if (finalPage.deleted && !remote && !engine.isAbsent(finalPage.id) && !hadBaseBefore) return 'delete';
    return null;
  }
  async function appendPending(knownFinalPage = null, { skip = null } = {}) {
    const appended = [];
    const queue = [...pendingOps];
    pendingOps = [];
    for (let index = 0; index < queue.length; index += 1) {
      const pending = queue[index];
      if (skip && pending.pageId === skip.pageId && pending.type === skip.type) {
        pendingOps.push(pending);
        continue;
      }
      try {
        // A transition whose conditional page write just succeeded
        // is already proven; re-reading that same page before
        // appending its operation is redundant. Older pending
        // operations still verify current cloud state first.
        const known = knownFinalPage?.id === pending.pageId;
        // Only the last pending op per page can match current
        // cloud state; an earlier opposite op (delete then
        // restore) was already proven when it transitioned and
        // must append in queue order, or it strands forever and
        // blocks acknowledgement/cleanup.
        const laterForPage = queue.slice(index + 1)
          .some((op) => op.pageId === pending.pageId);
        const remote = known ? { page: knownFinalPage }
          : laterForPage ? null : await cloudPage(pending.pageId);
        const matches = laterForPage || (pending.type === 'delete'
          ? !remote || remote.page.deleted
          : remote && !remote.page.deleted);
        if (!matches) { pendingOps.push(pending); continue; }
        const op = await lifecycle.appendOperation({
          type: pending.type, pageId: pending.pageId, deviceId,
        });
        appliedOp = Math.max(appliedOp, op.seq);
        appended.push(op);
      } catch (error) {
        // Keep this and every not-yet-attempted operation pending;
        // operations already appended above stay removed, so a
        // retry cannot duplicate them.
        pendingOps.push(pending, ...queue.slice(index + 1));
        throw error;
      }
    }
    return appended;
  }

  function predictedTransition(page, remoteBefore, hadBaseBefore) {
    return transitionType(remoteBefore, normalizePage(page), hadBaseBefore);
  }
  // Allocation must not tax a conflict that review already proves:
  // predict the engine's merge result from base/local/remote and
  // allocate only for a transition that merge would actually
  // write. A writer landing after review can still turn the page
  // PUT into a conflict; then the allocation is only a gap.
  function predictedPushTransition(page, remoteBefore, hadBaseBefore) {
    const local = normalizePage(page);
    if (!remoteBefore) {
      return !hadBaseBefore && !engine.isAbsent(page.id) && local.deleted
        ? 'delete' : null;
    }
    if (serializePage(remoteBefore.page) === serializePage(local)) return null;
    let finalPage = local;
    if (engine.baseRev(page.id) !== remoteBefore.rev) {
      const ancestor = engine.basePage(page.id) ?? {
        ...local, title: '', lines: [], tags: [], date: null, icon: null,
        color: null, parentId: null, order: 0, tabId: null, links: [],
        taskDone: false, reminderAt: null, repeat: null, deleted: false,
      };
      const merged = mergePages(ancestor, local, remoteBefore.page);
      if (!merged.ok) return null;
      finalPage = merged.page;
    }
    return transitionType(remoteBefore, finalPage, hadBaseBefore);
  }

  // After the fresh device-active guard (and review), sequence
  // allocation overlaps the conditional page PUT: one network
  // round for both writes instead of page -> sequence -> record.
  // The operation record is created only in finish, after both
  // allocation and the page transition are proven. Allocation
  // gaps are harmless; numbers are never reused.
  async function writeWithAllocation(predicted, writeAction) {
    if (!predicted) return { result: await writeAction(), allocationOutcome: null };
    // A fetched Pull can hide net-zero delete+restore ops from
    // another device, leaving the persisted sequence revision
    // stale (live mobile delete: 4214ms/8 through 412 recovery).
    // Refresh it read-only, overlapped with the page PUT, only
    // when that debt is known; ordinary sync/edit pays nothing.
    const allocationPromise = (sequenceRefreshNeeded
      ? lifecycle.readOperationWatermark().then(() => { sequenceRefreshNeeded = false; })
      : Promise.resolve())
      .then(() => lifecycle.allocateOperation()).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    );
    let result;
    try {
      result = await writeAction();
    } catch (error) {
      await allocationPromise; // gap only; page failure is primary
      throw error;
    }
    return { result, allocationOutcome: await allocationPromise };
  }

  async function finish(remoteBefore, finalPage, hadBaseBefore, {
    acknowledgeWatermark = false,
    allocationOutcome = null,
  } = {}) {
    const type = transitionType(remoteBefore, finalPage, hadBaseBefore);
    if (type && !(pendingOps.at(-1)?.pageId === finalPage.id && pendingOps.at(-1)?.type === type)) {
      pendingOps.push({ type, pageId: finalPage.id });
    }
    let appended = [];
    let warning = '';
    let skip = null;
    if (type && allocationOutcome?.status === 'fulfilled') {
      try {
        let op;
        try {
          op = await lifecycle.appendAllocatedOperation({
            seq: allocationOutcome.value.seq, type, pageId: finalPage.id, deviceId,
          });
        } catch (error) {
          if (error?.code !== 'rev-mismatch') throw error;
          // 409 collision with different bytes: reallocate. The
          // collided number is never reused.
          op = await lifecycle.appendOperation({ type, pageId: finalPage.id, deviceId });
        }
        appliedOp = Math.max(appliedOp, op.seq);
        appended.push(op);
        const queuedAt = pendingOps.findIndex((pending) =>
          pending.pageId === finalPage.id && pending.type === type);
        if (queuedAt >= 0) pendingOps.splice(queuedAt, 1);
      } catch (error) {
        warning = `Page transition saved, but the delete/restore operation record is pending and will retry: ${error.message}`;
        skip = { type, pageId: finalPage.id };
      }
    } else if (type && allocationOutcome?.status === 'rejected') {
      warning = `Page transition saved, but delete/restore sequence allocation is pending and will retry: ${allocationOutcome.reason?.message ?? 'allocation failed'}`;
      skip = { type, pageId: finalPage.id };
    }
    try {
      appended = [...appended, ...await appendPending(finalPage, { skip })];
    } catch (error) {
      if (!warning) {
        warning = `Page transition saved, but the delete/restore operation record is pending and will retry: ${error.message}`;
      }
    }
    // Presence acknowledgement of our own just-appended operation
    // is accounting, not safety: deferring it keeps one serial
    // Graph write off the delete/restore critical path. Cleanup
    // stays conservative until the next Pull lifecycle
    // acknowledgement or devices refresh. While any operation is
    // pending, never acknowledge the allocated watermark: the
    // record has not landed, so no device may look applied.
    const ownAppendDeferred = appended.length && !warning;
    if (ownAppendDeferred) { deferredWatermarkCheck = true; ownAppendAckDebt = true; }
    if (cleanForAcknowledgement() && !ownAppendDeferred && (type || warning || acknowledgeWatermark
        || (finalPage.deleted && (!remoteBefore || remoteBefore.page.deleted)))) {
      await syncPresence({ acknowledgeWatermark: true });
    }
    return { appended, warning, pendingOperation: pendingOps.length > 0 };
  }

  async function pullInner() {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    const timings = { layoutMs: 0, pendingMs: 0, presenceMs: 0, indexMs: 0, fetchMs: 0, watermarkMs: 0 };
    let phase = performance.now();
    await store.ensureLayout();
    timings.layoutMs = Math.round(performance.now() - phase);

    let appended = [];
    let pendingWarning = '';
    if (pendingOps.length) {
      phase = performance.now();
      try {
        // Pending-record retry is a write: fresh active guard
        // first, so a deactivated device writes nothing on Pull.
        await requireActive('delete/restore log append', { force: true });
        appended = await appendPending();
      } catch (error) {
        pendingWarning = `Delete/restore operation record is still pending and will retry: ${error.message}`;
      }
      timings.pendingMs = Math.round(performance.now() - phase);
    }

    // Start the sequence-cache refresh as soon as Pull proves a
    // delete/restore/absent signal, overlapping trash/sequence
    // reads with the remaining page fetches instead of paying
    // them serially after Pull (live detection was 3590ms/5).
    // This is read-only accounting; acknowledgement still waits
    // for the clean/held decision below.
    let watermarkPromise = null;
    const startWatermark = () => {
      startPresenceIdentity();
      if (cleanForAcknowledgement()) startPresenceRefresh();
      watermarkPromise ??= lifecycle.readOperationWatermark().then(
        (watermark) => ({ watermark }),
        (error) => ({ error }),
      );
    };
    // A pre-existing deferred debt must not tax an ordinary
    // fetched Pull: live mobile tag/date Pull paid 2233ms/4
    // Graph (device stat + trash-index overlapped with the two
    // page requests) even though appliedOp already equalled the
    // watermark. Only a no-fetch Pull starts the debt check
    // inline; a fetched ordinary page leaves the debt for the
    // background ack after sync returns. Lifecycle signals still
    // start immediately and overlap page fetches. Cleanup stays
    // guarded by the presence card until that ack lands.
    let result;
    try {
      result = await engine.pull({
        onOperationSignal: startWatermark,
        onNoFetch: () => {
          if (acknowledgementDebt() && !dirtyPageIds().length && !ackPromise) {
            startWatermark();
          }
        },
      });
    } catch (error) {
      // Sibling pages may already have applied a lifecycle
      // transition before the failure; owe a watermark check so
      // acknowledgement cannot strand at the old appliedOp.
      deferredWatermarkCheck = true;
      sequenceRefreshNeeded = true;
      pullIndexComplete = false;
      throw error;
    }
    timings.indexMs = result.timings?.indexMs ?? 0;
    timings.fetchMs = result.timings?.fetchMs ?? 0;

    // Request budget: warm no-change Pull is one scoped
    // pages-index request; an ordinary remote edit is index +
    // changed page content only. A delete/restore/newly-absent
    // signal acknowledges immediately when clean; a held or
    // conflicting lifecycle signal still refreshes the sequence
    // cache (trash index + sequence content, no presence
    // acknowledgement), so a later delete/restore resolution
    // allocates warm instead of paying a stale-sequence 412,
    // resolve listing, and re-warm. A clean fetched
    // Pull with no signal may still hide a net-zero delete+restore
    // pair, so it owes exactly one deferred watermark check merged
    // into a later sync; ordinary no-change syncs without that
    // debt never read trash/. Local pending/held/conflict work
    // never acknowledges and keeps the debt for a clean later sync.
    const lifecycleNeeded = result.operationReview?.needed === true;
    const requestedName = deviceName();
    const nameChanged = presenceKnown && requestedName
      && requestedName !== 'Unnamed device' && ownName && requestedName !== ownName;
    const clean = cleanForAcknowledgement(result.held);
    const deferredBefore = acknowledgementDebt();
    let watermarkCheck = {
      deferred: deferredBefore, checked: false, watermark: null, advanced: false,
    };
    if (clean && ackPromise && !lifecycleNeeded) {
      // A background ack from the previous edit sync is already
      // paying this debt; await it rather than reading trash/
      // again. If it skipped or failed, the debt remains and the
      // inline path below retries it in this clean Pull.
      const ack = await ackPromise;
      if (!acknowledgementDebt()) {
        watermarkCheck = {
          deferred: true, checked: true, background: true,
          watermark: ack?.watermark ?? appliedOp,
          advanced: ack?.advanced ?? false,
        };
      }
    }
    if (clean && (lifecycleNeeded || (deferredBefore && !result.pulled?.length)) && !watermarkCheck.checked) {
      phase = performance.now();
      try {
        const beforeAppliedOp = appliedOp;
        const settled = watermarkPromise ? await watermarkPromise : null;
        if (settled?.error) throw settled.error;
        const watermark = settled?.watermark ?? await lifecycle.readOperationWatermark();
        sequenceRefreshNeeded = false;
        if (presenceIdentityPromise) await presenceIdentityPromise;
        if (presenceRefreshPromise) {
          const refreshed = await presenceRefreshPromise;
          if (refreshed?.error) throw refreshed.error;
        }
        if (!ownActive) throw new Error('this device is deactivated; acknowledgement deferred');
        await syncPresence({
          knownWatermark: watermark,
          knownExisting: ownCard ?? undefined,
        });
        deferredWatermarkCheck = false;
        watermarkCheck = {
          deferred: deferredBefore, checked: true, watermark,
          advanced: appliedOp > beforeAppliedOp,
        };
      } catch (error) {
        // Page content already landed; keep the debt and name the
        // failure instead of failing the whole Pull or acking.
        deferredWatermarkCheck = true;
        pendingWarning = [pendingWarning,
          `Delete/restore operation check is still pending and will retry: ${error.message}`]
          .filter(Boolean).join(' ');
        watermarkCheck = { ...watermarkCheck, failed: true };
      }
      timings.watermarkMs = Math.round(performance.now() - phase);
    } else if (lifecycleNeeded) {
      phase = performance.now();
      try {
        const settled = watermarkPromise ? await watermarkPromise : null;
        if (settled?.error) throw settled.error;
        const watermark = settled?.watermark ?? await lifecycle.readOperationWatermark();
        sequenceRefreshNeeded = false;
        deferredWatermarkCheck = true;
        watermarkCheck = {
          deferred: true, checked: true, watermark,
          advanced: false, sequenceRefreshed: true,
        };
      } catch (error) {
        deferredWatermarkCheck = true;
        pendingWarning = [pendingWarning,
          `Delete/restore operation check is still pending and will retry: ${error.message}`]
          .filter(Boolean).join(' ');
        watermarkCheck = { ...watermarkCheck, deferred: true, failed: true };
      }
      timings.watermarkMs = Math.round(performance.now() - phase);
    } else if (!presenceKnown) {
      phase = performance.now();
      await ensureOwnPresence();
      timings.presenceMs = Math.round(performance.now() - phase);
    } else if (nameChanged && clean) {
      phase = performance.now();
      await syncPresence();
      timings.presenceMs = Math.round(performance.now() - phase);
    }
    // A background ack proved a watermark read before this Pull,
    // so a page fetched here can still hide a newer net-zero pair
    // and owes a fresh deferred check.
    if ((!watermarkCheck.checked || watermarkCheck.background)
        && clean && result.pulled?.length && appliedOp > 0) {
      deferredWatermarkCheck = true;
      sequenceRefreshNeeded = true;
      watermarkCheck = { ...watermarkCheck, deferred: true };
    }

    heldIds = new Set(result.held);
    pullIndexComplete = true;
    pullIndex = new Map((result.index ?? []).map((entry) => [entry.id, entry.rev]));
    pullItemIds = new Map((result.index ?? []).map((entry) => [entry.id, entry.itemId ?? null]));
    pullHeldEntries = new Map(Object.entries(result.heldEntries ?? {}));
    return {
      ...result,
      appended,
      pendingOps: pendingOps.map((op) => ({ ...op })),
      warning: pendingWarning,
      durationMs: Math.round(performance.now() - started),
      timings,
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownActive,
      ownName,
      tagHeld: tagSession.heldIssues(),
      tagUnknownIds: tagSession.unknownIds(),
      watermarkCheck,
      deferredWatermarkCheck: acknowledgementDebt(),
    };
  }

  async function pushOnePageInner(page, restartDepth = 0) {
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
    //
    // Explicit Push after reload used to pay resolve-index +
    // review-content for the parent and again for every reparented
    // child (live parent delete: 5678ms/9 Graph), even though the
    // exact base page/revision were persisted. Now: a persisted
    // base item id is reused directly (conditional PUT is the
    // guard; a cloud move 412s into fresh review/merge/conflict),
    // and a legacy base without an id pays ONE scoped pages-index
    // overlapped with the device-active stat. That index proves
    // the parent revision and seeds every child's id/revision, so
    // reparenting is one conditional PUT per child, no re-review.
    const basePage = engine.basePage(page.id);
    const baseRev = engine.baseRev(page.id);
    const baseItemId = engine.baseItemId?.(page.id) ?? pullItemIds.get(page.id) ?? null;
    let reviewedEntry;
    let reviewReason;
    if (pullIndex && basePage && pullIndex.get(page.id) === baseRev) {
      reviewedEntry = { text: serializePage(basePage), rev: baseRev, id: baseItemId };
      reviewReason = 'pull-index-reused';
    } else if (pullIndexComplete && !basePage && !engine.isAbsent(page.id) && !pullIndex.has(page.id)) {
      reviewedEntry = null;
      reviewReason = 'pull-index-absent-new-page';
    } else if (pullHeldEntries.has(page.id)
        && pullHeldEntries.get(page.id).rev === pullIndex?.get(page.id)) {
      // Pull already fetched this exact remote revision for the
      // held edit. Re-reading it before merge/conflict detection is
      // redundant; the conditional merged PUT still guards a writer
      // landing after Pull and falls back to fresh review on 412.
      const held = pullHeldEntries.get(page.id);
      reviewedEntry = { text: serializePage(held.page), rev: held.rev, id: held.id ?? baseItemId };
      reviewReason = 'pull-held-entry-reused';
    } else if (pullIndexComplete && basePage && !pullIndex.has(page.id)) {
      // Complete index proved permanent absence; engine turns a
      // live local edit into the explicit remote-deleted conflict
      // and an accepted deletion into already-deleted. No PUT.
      reviewedEntry = null;
      reviewReason = 'pull-index-absent';
    } else if (basePage && baseRev && baseItemId && !pullIndexComplete) {
      // Never when a complete index already proved this page
      // absent/changed: that is the returning-after-cleanup case,
      // where an optimistic PUT could resurrect a permanently
      // removed page. A write-seeded partial index is not proof.
      reviewedEntry = { text: serializePage(basePage), rev: baseRev, id: baseItemId };
      reviewReason = 'known-base-reused';
    } else {
      reviewReason = 'pages-index-review';
    }
    async function reviewFromIndex() {
      if (!store.listEntries) {
        reviewReason = 'fresh-review-read';
        return store.readContent
          ? store.readContent(pagePath(page.id), { reason: 'page-review' })
          : store.read(pagePath(page.id), { reason: 'page-review' });
      }
      const entries = await store.listEntries('pages/');
      pullIndexComplete = true;
      pullIndex = new Map();
      pullItemIds = new Map();
      for (const entry of entries) {
        const id = entry.path.slice('pages/'.length).replace(/\.json$/, '');
        pullIndex.set(id, entry.rev ?? null);
        pullItemIds.set(id, entry.id ?? null);
      }
      const entry = entries.find((item) => item.path === pagePath(page.id)) ?? null;
      if (!entry) {
        reviewReason = 'pages-index-absent';
        return null;
      }
      if (basePage && entry.rev && entry.rev === baseRev) {
        reviewReason = 'pages-index-reused';
        return { text: serializePage(basePage), rev: baseRev, id: entry.id ?? baseItemId };
      }
      // Cloud moved since base (or an unknown page already exists):
      // merge/conflict needs the exact remote text. The listing
      // just cached this item id/revision, so this is content-only.
      reviewReason = 'pages-index-changed-content';
      return store.readContent
        ? store.readContent(pagePath(page.id), { reason: 'page-review', knownRev: entry.rev ?? null })
        : store.read(pagePath(page.id), { reason: 'page-review' });
    }
    const [, remoteEntry] = await Promise.all([
      timed('activeMs', () => requireActive('Push')),
      timed('reviewMs', async () => (reviewReason === 'pages-index-review'
        ? reviewFromIndex()
        : reviewedEntry)),
    ]);
    const newerLocal = engine.getLocal(page.id);
    if (restartDepth < 3 && newerLocal
        && serializePage(newerLocal) !== serializePage(page)) {
      // Edit saved during guard/review: push the newer copy
      // through the same guards instead of the stale snapshot.
      return pushOnePageInner(newerLocal, restartDepth + 1);
    }
    const hadBaseBefore = Boolean(basePage);
    const remoteBeforePredicted = remoteEntry
      ? { page: parsePage(remoteEntry.text), rev: remoteEntry.rev } : null;
    const predicted = predictedPushTransition(page, remoteBeforePredicted, hadBaseBefore);
    phase = performance.now();
    const { result, allocationOutcome } = await writeWithAllocation(
      predicted,
      () => engine.push(page, { reviewedEntry: remoteEntry }),
    );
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
    pullHeldEntries.delete(page.id); // proven write supersedes held remote copy
    // The conditional write just proved the new cloud revision.
    // Record it in the Pull index so the next explicit Push of
    // this page (for example Restore right after Delete) reuses
    // it instead of paying a fresh review read for a revision
    // this device itself just wrote.
    if (result.rev) {
      if (!pullIndex) pullIndex = new Map();
      pullIndex.set(page.id, result.rev);
      if (result.id) pullItemIds.set(page.id, result.id);
    }
    const finalPage = result.page ?? page;
    phase = performance.now();
    const { appended, warning, pendingOperation } = await queueFinish(() => finish(
      result.remoteBefore ?? null, finalPage, hadBaseBefore, { allocationOutcome },
    ));
    timings.finishMs = Math.round(performance.now() - phase);
    return {
      ...result,
      // Never report synced/merged until the operation record
      // has landed; a pending record is its own explicit state.
      status: pendingOperation ? 'pending-operation' : result.status,
      page: finalPage,
      appended,
      warning,
      pendingOperation,
      durationMs: Math.round(performance.now() - started),
      timings,
      requests: requestDelta(requestsBefore),
      appliedOp,
      ownName,
      reviewReason,
    };
  }

  // Owner delete-parent rule: children are not moved while the
  // delete is merely local or conflicted. Only after the parent
  // delete is proven in the cloud do live direct children move to
  // the nearest live ancestor (grandparent first) or root, each by
  // its own conditional page write so a concurrent child edit
  // merges and a concurrent child move conflicts visibly. Cascade
  // happens only through deletePage(..., { cascade: true }).
  async function reparentChildrenAfterDelete(finalPage) {
    if (!finalPage?.deleted) return [];
    const plan = deleteParentPlan(candidatePages(finalPage), finalPage.id);
    const results = [];
    let cursor = 0;
    async function worker() {
      while (cursor < plan.reparent.length) {
        const move = plan.reparent[cursor++];
        const child = engine.getLocal(move.pageId);
        if (!child || child.deleted || child.parentId !== finalPage.id) continue;
        if (conflicts.has(child.id) || heldIds.has(child.id)) {
          results.push({
            status: 'held', reason: 'child-conflict-held', page: child,
            reparent: move,
            conflicts: [{ line: -1, reason: 'child-conflict-held', pageId: child.id }],
          });
          continue;
        }
        const moved = { ...child, parentId: move.toParentId };
        engine.setLocal(moved);
        try {
          const result = await pushOnePageInner(moved);
          results.push({ ...result, reparent: move });
        } catch (error) {
          heldIds.add(child.id);
          results.push({
            status: 'failed', reason: 'child-reparent-failed', page: moved,
            reparent: move, error,
            warning: `Parent deleted, but moving child ${child.id} is pending: ${error.message}`,
          });
        }
      }
    }
    await Promise.all(Array.from(
      { length: Math.min(4, plan.reparent.length) }, worker,
    ));
    return results.sort((a, b) => plan.reparent.findIndex((move) => move.pageId === a.page.id)
      - plan.reparent.findIndex((move) => move.pageId === b.page.id));
  }
  function withRelatedResults(result, relatedResults, started, requestsBefore) {
    if (!relatedResults.length) return { ...result, relatedResults };
    const relatedConflict = relatedResults.find((item) => item.status === 'conflict');
    const relatedHeld = relatedResults.find((item) =>
      ['held', 'failed', 'pending-operation'].includes(item.status));
    const warnings = relatedResults.map((item) => item.warning).filter(Boolean);
    return {
      ...result,
      status: result.status === 'pending-operation' ? result.status
        : relatedConflict ? 'conflict'
        : relatedHeld ? 'held' : result.status,
      conflicts: relatedConflict
        ? [...(result.conflicts ?? []), ...(relatedConflict.conflicts ?? [])]
        : result.conflicts,
      warning: [result.warning, ...warnings].filter(Boolean).join('\n'),
      relatedResults,
      reparented: relatedResults.filter((item) =>
        ['synced', 'merged'].includes(item.status)).length,
      durationMs: Math.round(performance.now() - started),
      requests: requestDelta(requestsBefore),
      appliedOp,
    };
  }
  async function pushPageInner(page) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    const result = await pushOnePageInner(page);
    if (!['synced', 'merged', 'already-deleted'].includes(result.status)
        || !(result.page ?? page).deleted) {
      return { ...result, relatedResults: [] };
    }
    const relatedResults = await reparentChildrenAfterDelete(result.page ?? page);
    return withRelatedResults(result, relatedResults, started, requestsBefore);
  }

  async function pushDirty() {
    const localById = new Map(engine.listLocal().map((page) => [page.id, page]));
    const depthCache = new Map();
    const depth = (page) => {
      if (depthCache.has(page.id)) return depthCache.get(page.id);
      const chain = [];
      const seen = new Set();
      let current = page;
      while (current?.parentId && localById.has(current.parentId)
        && !seen.has(current.id) && !depthCache.has(current.id)) {
        seen.add(current.id);
        chain.push(current);
        current = localById.get(current.parentId);
      }
      let value = current && depthCache.has(current.id)
        ? depthCache.get(current.id) : 0;
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        value += 1;
        depthCache.set(chain[i].id, value);
      }
      if (!chain.length) depthCache.set(page.id, 0);
      return depthCache.get(page.id);
    };
    const dirty = engine.dirtyPages(PROOF_PAGE_ID)
      .sort((a, b) => depth(a) - depth(b) || a.order - b.order || a.id.localeCompare(b.id));
    const pending = new Map();
    for (const page of dirty) {
      // Created and deleted before ever syncing: nothing exists in
      // the cloud to delete, so no marker or operation is uploaded.
      if (page.deleted && !engine.basePage(page.id) && !engine.isAbsent(page.id)) {
        engine.markAbsent(page);
        heldIds.delete(page.id);
      } else pending.set(page.id, page);
    }
    const resultsById = new Map();
    const errors = [];
    const succeeded = (result) => ['synced', 'merged', 'already-deleted'].includes(result?.status);
    // Independent dirty pages upload with bounded parallelism.
    // A dirty parent always completes before its child starts; if
    // the parent conflicts/fails, the child is held locally rather
    // than uploaded pointing at a parent the cloud does not have.
    // Result order remains the deterministic parent-first order.
    while (pending.size) {
      let progressed = false;
      for (const page of [...pending.values()]) {
        if (!page.parentId || !resultsById.has(page.parentId)) continue;
        if (!succeeded(resultsById.get(page.parentId))) {
          resultsById.set(page.id, {
            status: 'held', reason: 'parent-not-synced', page,
            conflicts: [{ line: -1, reason: 'parent-not-synced', parentId: page.parentId }],
          });
          heldIds.add(page.id);
          pending.delete(page.id);
          progressed = true;
        }
      }
      const ready = [...pending.values()]
        .filter((page) => !page.parentId || !pending.has(page.parentId));
      if (!ready.length) {
        if (progressed) continue;
        // Parent cycle: let the relation guard judge one page
        // explicitly instead of spinning or uploading the cycle.
        ready.push(pending.values().next().value);
      }
      let cursor = 0;
      async function worker() {
        while (cursor < ready.length) {
          const captured = ready[cursor++];
          const page = engine.getLocal(captured.id) ?? captured;
          pending.delete(page.id);
          try {
            const result = await pushPage(page);
            resultsById.set(page.id, result);
            for (const related of result.relatedResults ?? []) {
              if (pending.has(related.page.id)) {
                pending.delete(related.page.id);
                resultsById.set(related.page.id, related);
              }
            }
          } catch (error) {
            errors.push(error);
            resultsById.set(page.id, { status: 'failed', page, error });
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, ready.length) }, worker));
    }
    const results = dirty
      .filter((page) => resultsById.has(page.id))
      .map((page) => resultsById.get(page.id));
    if (errors.length) {
      errors[0].pushResults = results;
      throw errors[0];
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
    rememberLocallyAuthoredUnknownTags();
    const deferredBeforeSync = acknowledgementDebt();
    ownAppendAckDebt = false;
    const dirtyBefore = engine.dirtyIds(PROOF_PAGE_ID).length > 0;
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
    // Tag definitions are display data, not part of the page
    // Pull critical path. Ids referenced by synced base pages
    // (including unchanged pages and held remote revisions) earn
    // one background scoped refresh after this sync returns;
    // this also repairs a definition missed/failed on first
    // sight. Locally authored unknown ids are excluded, known
    // and proved-absent ids cost zero, and the assignment stays
    // preserved/visible on the page while the label refreshes.
    rememberLocallyAuthoredUnknownTags();
    const syncedReferencedTagIds = [
      ...engine.listBase(),
      ...Object.values(pullResult.heldEntries ?? {}).map((entry) => entry.page),
    ].filter((page) => page && !page.deleted)
      .flatMap((page) => page.tags)
      .filter((id) => !locallyAuthoredUnknownTagIds.has(id));
    // Phase 1 ends when both the Pull index and the overlapped
    // fresh active guard finish. The guard wait beyond Pull is
    // named activeWaitMs, never unexplained other time.
    const tagRefreshMs = 0;
    const phase1Ms = Math.round(performance.now() - started);
    const activeWaitMs = Math.max(0, phase1Ms - pullResult.durationMs - tagRefreshMs);
    const pushStarted = performance.now();
    const pushes = await pushDirty();
    // A deferred watermark debt must not starve behind a stream of
    // fetched/dirty syncs, but it also must not tax the ordinary
    // edit sync: once this sync's pushes leave the device clean,
    // the acknowledgement finishes in the background (one
    // trash-index, sequence content only if its revision moved,
    // presence write only if appliedOp advances). The edit sync
    // returns at its ordinary budget; cleanup remains guarded
    // until the ack actually lands.
    let postPushWatermark = null;
    if ((deferredBeforeSync || ownAppendAckDebt) && acknowledgementDebt() && cleanForAcknowledgement()
        && !pushes.some((result) => ['conflict', 'held', 'pending-operation'].includes(result.status))) {
      scheduleBackgroundAck();
      postPushWatermark = { checked: false, scheduled: true };
    }
    const tagRefreshScheduled =
      scheduleBackgroundTagRefresh(syncedReferencedTagIds) !== null;
    const pushMs = Math.round(performance.now() - pushStarted);
    const otherMs = Math.max(0, Math.round(performance.now() - started) - phase1Ms - pushMs);
    const totalMs = phase1Ms + pushMs + otherMs;
    const relatedResults = pushes.flatMap((result) => result.relatedResults ?? [])
      .filter((related) => !pushes.some((result) => result.page?.id === related.page.id));
    const conflictResults = [
      ...pushes.filter((result) => result.status === 'conflict'),
      ...relatedResults.filter((result) => result.status === 'conflict'),
    ];
    const pendingResults = pushes.filter((result) => result.status === 'pending-operation');
    return {
      pull: pullResult,
      pushes,
      pushed: [...pushes, ...relatedResults]
        .filter((result) => ['synced', 'merged'].includes(result.status)).length,
      pendingOperations: pendingOps.map((op) => ({ ...op })),
      pendingResults,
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
      tagRefresh: null,
      tagRefreshScheduled,
      tagRefreshWarning: '',
      tagHeld: tagSession.heldIssues(),
      tagUnknownIds: tagSession.unknownIds(),
      postPushWatermark,
      deferredWatermarkCheck: acknowledgementDebt(),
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
      conflict.remote ? { page: conflict.remote, rev: conflict.remoteRev, id: conflict.remoteId ?? pullItemIds.get(page.id) ?? null } : null,
    ]);
    const hadBaseBefore = Boolean(engine.basePage(page.id));
    const predicted = conflict.remoteRev === null && page.deleted
      ? null : predictedTransition(page, remoteBefore, hadBaseBefore);
    const { result, allocationOutcome } = await writeWithAllocation(
      predicted,
      () => engine.resolveWith(page, conflict.remoteRev, {
        knownItemId: conflict.remoteId ?? pullItemIds.get(page.id) ?? null,
      }),
    );
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return {
        ...result, durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore), appliedOp,
      };
    }
    conflicts.delete(page.id);
    heldIds.delete(page.id);
    pullHeldEntries.delete(page.id); // explicit final supersedes held remote copy
    const { appended, warning, pendingOperation } = await queueFinish(() => finish(remoteBefore, page, hadBaseBefore, {
      allocationOutcome,
      acknowledgeWatermark: conflict.conflicts?.some(
        (item) => item.reason === 'delete-vs-edit',
      ) || conflict.reason === 'remote-deleted',
    }));
    if (result.rev) {
      if (!pullIndex) pullIndex = new Map();
      pullIndex.set(page.id, result.rev);
      if (result.id) pullItemIds.set(page.id, result.id);
    }
    const relatedResults = page.deleted
      ? await reparentChildrenAfterDelete(page) : [];
    return withRelatedResults({
      ...result,
      status: pendingOperation ? 'pending-operation' : result.status,
      page, appended, warning, pendingOperation,
      durationMs: Math.round(performance.now() - started),
      requests: requestDelta(requestsBefore), appliedOp,
    }, relatedResults, started, requestsBefore);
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
    // readSnapshots content-verifies its highest entry, so this
    // coverage can be reused by a following cleanup.
    if (snapshots.length) {
      verifiedSnapshotSeq = Math.max(
        verifiedSnapshotSeq ?? 0, snapshots.at(-1).snapshot.throughSeq ?? 0,
      );
    }
    const requestedName = deviceName();
    const nameMismatch = own && requestedName && requestedName !== 'Unnamed device'
      && own.name !== requestedName;
    // Devices refresh already read operations, sequence, and
    // snapshots. A clean current device acknowledges that exact
    // watermark with no extra reads and a presence write only if
    // appliedOp advances. Dirty/held/conflict/pending work keeps
    // the old card, so cleanup stays guarded.
    const watermark = lifecycle.knownOperationWatermark({ operations, snapshots });
    const clean = cleanForAcknowledgement();
    const beforeAppliedOp = appliedOp;
    if (!own || nameMismatch || appliedOp > (own?.appliedOp ?? 0)
        || (clean && watermark > (own?.appliedOp ?? 0))) {
      own = clean
        ? await syncPresence({ knownWatermark: watermark, knownExisting: own })
        : await syncPresence({
          lastSyncAt: own ? null : new Date().toISOString(), knownExisting: own,
        });
      const index = cards.findIndex((card) => card.deviceId === deviceId);
      if (index >= 0) cards[index] = own; else cards.push(own);
      if (clean) deferredWatermarkCheck = false;
    } else if (clean) {
      deferredWatermarkCheck = false;
    }
    return {
      cards, operations, snapshots, appliedOp, ownActive, ownName,
      watermarkCheck: {
        checked: true, watermark, advanced: appliedOp > beforeAppliedOp,
        deferred: deferredWatermarkCheck,
      },
      deferredWatermarkCheck,
    };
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
  // Snapshot and cleanup are explicit user operations with the
  // same measured ledger/history evidence as a sync: snapshot
  // includes its devices review, upload, and cloud readback;
  // cleanup includes its guarded reads and conditional deletes.
  async function createSnapshotInner({ activeAlreadyChecked = false } = {}) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try {
      // Fast path: no full devices refresh. Lifecycle reads the
      // trash/backups/devices indexes in parallel and embeds the
      // operation index; prior snapshot and operation bodies are
      // not read (live v0.6.13 paid 21 Graph requests doing so).
      await store.ensureLayout();
      if (!activeAlreadyChecked) await requireActive('Create snapshot', { force: true });
      const result = await lifecycle.createSnapshot({ deviceId, page: null });
      verifiedSnapshotSeq = Math.max(
        verifiedSnapshotSeq ?? 0, result.snapshot.throughSeq ?? 0,
      );
      const cards = result.presenceCards ?? [];
      let own = cards.find((card) => card.deviceId === deviceId) ?? null;
      if (own) rememberCard(own);
      // Preserve the old refresh side effect: a clean current
      // device acknowledges the snapshot watermark, writing its
      // card only when appliedOp actually advances. Dirty/held/
      // conflict work never acknowledges.
      const watermark = result.watermark ?? result.snapshot.throughSeq ?? 0;
      if (cleanForAcknowledgement()
          && (!own || watermark > (own.appliedOp ?? 0)
            || appliedOp > (own.appliedOp ?? 0))) {
        own = await syncPresence({ knownWatermark: watermark, knownExisting: own });
        const index = cards.findIndex((card) => card.deviceId === deviceId);
        if (index >= 0) cards[index] = own; else cards.push(own);
        deferredWatermarkCheck = false;
      }
      const devices = {
        cards,
        operations: result.operationIndex ?? [],
        snapshots: (result.priorSnapshots ?? []).map((entry) => ({
          path: entry.path, rev: entry.rev,
          snapshot: { throughSeq: entry.throughSeq ?? 0, indexed: true },
        })),
        appliedOp, ownActive, ownName,
      };
      return {
        ...result, devices,
        durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore),
      };
    } catch (error) {
      throw attachFailure(error, started, requestsBefore, 'snapshot');
    }
  }
  const createSnapshot = () => createSnapshotInner();
  async function previewSnapshotRetention(options = {}) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try {
      const result = await lifecycle.previewSnapshotRetention(options);
      return {
        ...result,
        durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore),
      };
    } catch (error) {
      throw attachFailure(error, started, requestsBefore, 'snapshot-retention-preview');
    }
  }
  async function cleanupInner({ activeAlreadyChecked = false } = {}) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try {
      if (!activeAlreadyChecked) await requireActive('Clean up deletion log', { force: true });
      const result = await lifecycle.cleanup({
        knownSnapshotSeq: verifiedSnapshotSeq,
        // Exact synced base revisions prove deleted flags, so
        // cleanup need not re-read those page contents as marker
        // proof (live cleanup read both pages, 5449ms/9).
        knownPages: engine.exportState().base.map(([id, entry]) => ({
          id, rev: entry.rev, deleted: entry.page.deleted,
        })),
      });
      return {
        ...result,
        durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore),
      };
    } catch (error) {
      throw attachFailure(error, started, requestsBefore, 'cleanup');
    }
  }

  const cleanup = () => cleanupInner();
  async function pruneSnapshotRetention(options = {}) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try {
      await requireActive('Snapshot retention', { force: true });
      const result = await lifecycle.pruneSnapshotRetention(options);
      return {
        ...result,
        durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore),
      };
    } catch (error) {
      throw attachFailure(error, started, requestsBefore, 'snapshot-retention');
    }
  }

  // Weekly automation, off the ordinary sync path: snapshot
  // (skipped when a snapshot already landed at/after the due
  // instant, so two devices do not duplicate it), then guarded
  // cleanup, then approved retention. Cleanup guards are the
  // lifecycle guards unchanged: a lagging active device blocks
  // it and the result says so; retention never removes the
  // snapshot covering an incomplete deletion.
  async function runAutomation({
    dueAt = null,
    forceSnapshot = false,
    weeklySnapshot = true,
    cleanupAfterSnapshot = true,
    snapshotRetention = true,
  } = {}) {
    const started = performance.now();
    const requestsBefore = requestSnapshot();
    try {
      await store.ensureLayout();
      await requireActive('Weekly automation', { force: true });
      let snapshot = null;
      let snapshotSkipped = null;
      if (weeklySnapshot) {
        if (!forceSnapshot && dueAt) {
          const index = await lifecycle.readSnapshotIndex();
          // Only a snapshot inside this week's window
          // [dueAt, dueAt + 7d), not dated in the future beyond
          // a small clock skew, counts as this week's. A
          // future-dated snapshot must not suppress this week
          // or every later week until its date passes.
          const dueMs = Date.parse(dueAt);
          const existing = [...index].reverse().find((entry) => {
            const createdMs = entry.createdAt ? Date.parse(entry.createdAt) : Number.NaN;
            return Number.isFinite(createdMs)
              && createdMs >= dueMs
              && createdMs < dueMs + 7 * 24 * 60 * 60 * 1000
              && createdMs <= Date.now() + 5 * 60 * 1000;
          });
          if (existing) { snapshotSkipped = existing; verifiedSnapshotSeq = null; }
        }
        if (!snapshotSkipped) {
          snapshot = await createSnapshotInner({ activeAlreadyChecked: true });
        }
      }
      const cleanupResult = weeklySnapshot && cleanupAfterSnapshot
        ? await cleanupInner({ activeAlreadyChecked: true })
        : null;
      const retention = snapshotRetention
        ? await lifecycle.pruneSnapshotRetention()
        : null;
      const blocked = cleanupResult?.status === 'blocked'
        || cleanupResult?.status === 'partial'
        || retention?.status === 'partial';
      return {
        status: blocked ? 'partial' : 'completed',
        dueAt,
        snapshot,
        snapshotSkipped,
        cleanup: cleanupResult,
        retention,
        durationMs: Math.round(performance.now() - started),
        requests: requestDelta(requestsBefore),
      };
    } catch (error) {
      throw attachFailure(error, started, requestsBefore, 'automation');
    }
  }

  // Facade only: raw engine/lifecycle never leak to UI or
  // tests. Callers get named operations (markAbsent,
  // setDeviceActive, readOperations) and the injected tag port.
  return {
    pull,
    syncAll,
    pushPage,
    pushDirty,
    resolvePage,
    refreshDevices,
    createSnapshot,
    previewSnapshotRetention,
    pruneSnapshotRetention,
    runAutomation,
    cleanup,
    createLocalPage: ({ id, title = '', lines = [], tags = [], date = null, icon = null, color = null, parentId = null, order = 0, tabId = null, links = [], taskDone = false, reminderAt = null, repeat = null }) => {
      const page = createPage({ id, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat });
      engine.setLocal(page);
      return page;
    },
    setLocal: (page) => engine.setLocal(normalizePage(page)),
    // Explicit delete intent. Default: children move to the
    // nearest live ancestor/root after the delete syncs. Cascade
    // deletes live descendants locally only when explicitly chosen;
    // each still syncs as its own numbered delete transition.
    deletePage: (page, { cascade = false } = {}) => {
      const plan = deleteParentPlan(candidatePages(page), page.id, { cascade });
      engine.setLocal({ ...normalizePage(page), deleted: true });
      for (const id of plan.cascadeIds) {
        const descendant = engine.getLocal(id);
        if (descendant && !descendant.deleted) {
          engine.setLocal({ ...descendant, deleted: true });
        }
      }
      return plan;
    },
    markAbsent: (page) => engine.markAbsent(page),
    absentIds: () => engine.exportState().absent ?? [],
    setDeviceActive: (targetDeviceId, active) =>
      lifecycle.setDeviceActive(targetDeviceId, active),
    readOperations: () => lifecycle.readOperations(),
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
      dirty: engine.dirtyIds(PROOF_PAGE_ID),
      relationIssues: relationIssues(),
      pendingOps: pendingOps.map((op) => ({ ...op })),
      deferredWatermarkCheck: acknowledgementDebt(),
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
      presenceCards: lifecycle.exportPresenceCards?.() ?? [],
      snapshotState: lifecycle.exportSnapshotState?.() ?? null,
      operations: lifecycle.exportOperations?.() ?? [],
      sequence: lifecycle.exportSequence?.() ?? null,
      deferredWatermarkCheck: acknowledgementDebt(),
      sequenceRefreshNeeded,
      locallyAuthoredUnknownTagIds: [...locallyAuthoredUnknownTagIds],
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
      ownCardVerified = false;
      if (ownCard) lifecycle.seedPresence?.(ownCard);
      lifecycle.seedPresenceCards?.(state?.presenceCards);
      lifecycle.seedSnapshotState?.(state?.snapshotState);
      lifecycle.seedOperations?.(state?.operations);
      lifecycle.seedSequence?.(state?.sequence);
      deferredWatermarkCheck = state?.deferredWatermarkCheck === true
        || (ownCard !== null && appliedOp > (ownCard.appliedOp ?? 0));
      sequenceRefreshNeeded = state?.sequenceRefreshNeeded === true;
      locallyAuthoredUnknownTagIds = new Set(
        Array.isArray(state?.locallyAuthoredUnknownTagIds)
          ? state.locallyAuthoredUnknownTagIds : [],
      );
      tagSession.importState(state?.tags);
    },
    status: () => ({ appliedOp, ownActive, ownName, presenceKnown, pendingOps: [...pendingOps], held: [...heldIds], relationIssues: relationIssues(), deferredWatermarkCheck: acknowledgementDebt(), ackPending: ackPromise !== null, tagRefreshPending: tagRefreshPromise !== null, tagRefreshWarning: tagRefreshWarningState, lastTagRefresh, tagHeld: tagSession.heldIssues(), tagUnknownIds: tagSession.unknownIds() }),
    // Settles when a scheduled background acknowledgement lands
    // (or immediately when none is in flight). The UI persists
    // and re-renders on settle; tests await it for the ack proof.
    whenAcknowledged: () => ackPromise ?? Promise.resolve(null),
    // Settles when a scheduled background unknown-tag refresh
    // lands/fails; UI persists/re-renders, tests await the proof.
    whenTagsRefreshed: () => tagRefreshPromise ?? Promise.resolve(lastTagRefresh),
  };
}
