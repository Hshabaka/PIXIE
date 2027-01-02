// PIXIE features/pages/sync/transitions: Delete/restore transition prediction, sequence allocation overlap, operation append, and finish accounting.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { normalizePage, serializePage } from '../../../core/page.mjs';
import { mergePages } from '../../../core/merge.mjs';

// ctx-contract: requires=cleanForAcknowledgement,cloudPage,deviceId,engine,lifecycle,state,syncPresence install-requires=state provides=appendPending,finish,predictedPushTransition,predictedTransition,queueFinish,transitionType,writeWithAllocation
export function installTransitions(ctx) {
  const S = ctx.state;
function queueFinish(action) {
  const run = S.finishQueue.then(action, action);
  S.finishQueue = run.then(() => {}, () => {});
  return run;
}
function transitionType(remote, finalPage, hadBaseBefore) {
  if (finalPage.deleted && remote && !remote.page.deleted) return 'delete';
  if (!finalPage.deleted && (remote?.page.deleted || (!remote && hadBaseBefore))) return 'restore';
  if (finalPage.deleted && !remote && !ctx.engine.isAbsent(finalPage.id) && !hadBaseBefore) return 'delete';
  return null;
}
async function appendPending(knownFinalPage = null, { skip = null } = {}) {
  const appended = [];
  const queue = [...S.pendingOps];
  S.pendingOps = [];
  for (let index = 0; index < queue.length; index += 1) {
    const pending = queue[index];
    if (skip && pending.pageId === skip.pageId && pending.type === skip.type) {
      S.pendingOps.push(pending);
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
        : laterForPage ? null : await ctx.cloudPage(pending.pageId);
      const matches = laterForPage || (pending.type === 'delete'
        ? !remote || remote.page.deleted
        : remote && !remote.page.deleted);
      if (!matches) { S.pendingOps.push(pending); continue; }
      const op = await ctx.lifecycle.appendOperation({
        type: pending.type, pageId: pending.pageId, deviceId: ctx.deviceId,
      });
      S.appliedOp = Math.max(S.appliedOp, op.seq);
      appended.push(op);
    } catch (error) {
      // Keep this and every not-yet-attempted operation pending;
      // operations already appended above stay removed, so a
      // retry cannot duplicate them.
      S.pendingOps.push(pending, ...queue.slice(index + 1));
      throw error;
    }
  }
  return appended;
}

function predictedTransition(page, remoteBefore, hadBaseBefore) {
  return ctx.transitionType(remoteBefore, normalizePage(page), hadBaseBefore);
}
// Allocation must not tax a conflict that review already proves:
// predict the engine's merge result from base/local/remote and
// allocate only for a transition that merge would actually
// write. A writer landing after review can still turn the page
// PUT into a conflict; then the allocation is only a gap.
function predictedPushTransition(page, remoteBefore, hadBaseBefore) {
  const local = normalizePage(page);
  if (!remoteBefore) {
    return !hadBaseBefore && !ctx.engine.isAbsent(page.id) && local.deleted
      ? 'delete' : null;
  }
  if (serializePage(remoteBefore.page) === serializePage(local)) return null;
  let finalPage = local;
  if (ctx.engine.baseRev(page.id) !== remoteBefore.rev) {
    const ancestor = ctx.engine.basePage(page.id) ?? {
      ...local, title: '', lines: [], tags: [], date: null, icon: null,
      color: null, parentId: null, order: 0, tabId: null, links: [],
      taskDone: false, reminderAt: null, repeat: null, deleted: false, isFolder: false,
    };
    const merged = mergePages(ancestor, local, remoteBefore.page);
    if (!merged.ok) return null;
    finalPage = merged.page;
  }
  return ctx.transitionType(remoteBefore, finalPage, hadBaseBefore);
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
  const allocationPromise = (S.sequenceRefreshNeeded
    ? ctx.lifecycle.readOperationWatermark().then(() => { S.sequenceRefreshNeeded = false; })
    : Promise.resolve())
    .then(() => ctx.lifecycle.allocateOperation()).then(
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
  const type = ctx.transitionType(remoteBefore, finalPage, hadBaseBefore);
  if (type && !(S.pendingOps.at(-1)?.pageId === finalPage.id && S.pendingOps.at(-1)?.type === type)) {
    S.pendingOps.push({ type, pageId: finalPage.id });
  }
  let appended = [];
  let warning = '';
  let skip = null;
  if (type && allocationOutcome?.status === 'fulfilled') {
    try {
      let op;
      try {
        op = await ctx.lifecycle.appendAllocatedOperation({
          seq: allocationOutcome.value.seq, type, pageId: finalPage.id, deviceId: ctx.deviceId,
        });
      } catch (error) {
        if (error?.code !== 'rev-mismatch') throw error;
        // 409 collision with different bytes: reallocate. The
        // collided number is never reused.
        op = await ctx.lifecycle.appendOperation({ type, pageId: finalPage.id, deviceId: ctx.deviceId });
      }
      S.appliedOp = Math.max(S.appliedOp, op.seq);
      appended.push(op);
      const queuedAt = S.pendingOps.findIndex((pending) =>
        pending.pageId === finalPage.id && pending.type === type);
      if (queuedAt >= 0) S.pendingOps.splice(queuedAt, 1);
    } catch (error) {
      warning = `Page transition saved, but the delete/restore operation record is pending and will retry: ${error.message}`;
      skip = { type, pageId: finalPage.id };
    }
  } else if (type && allocationOutcome?.status === 'rejected') {
    warning = `Page transition saved, but delete/restore sequence allocation is pending and will retry: ${allocationOutcome.reason?.message ?? 'allocation failed'}`;
    skip = { type, pageId: finalPage.id };
  }
  try {
    appended = [...appended, ...await ctx.appendPending(finalPage, { skip })];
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
  if (ownAppendDeferred) { S.deferredWatermarkCheck = true; S.ownAppendAckDebt = true; }
  if (ctx.cleanForAcknowledgement() && !ownAppendDeferred && (type || warning || acknowledgeWatermark
      || (finalPage.deleted && (!remoteBefore || remoteBefore.page.deleted)))) {
    await ctx.syncPresence({ acknowledgeWatermark: true });
  }
  return { appended, warning, pendingOperation: S.pendingOps.length > 0 };
}

  Object.assign(ctx, { queueFinish, transitionType, appendPending, predictedTransition, predictedPushTransition, writeWithAllocation, finish });
}
