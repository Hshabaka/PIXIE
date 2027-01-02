// PIXIE ui/app/sync/attempt: one sync attempt and what follows it: the
// single-flight guard and its generation, the queued work that drains after
// it, and the retry timer with its backoff. Installed by ui/app.mjs on the
// shared ctx and S. It draws nothing; ui/app/status.mjs draws the result.
import { settleSyncActivity, shouldScheduleAutoSync } from '../../../features/pages/sync-status.mjs';

// ctx-contract: requires=RETRY_DELAYS_SECONDS,render,renderSyncState,resolve,session,state,syncNow install-requires=RETRY_DELAYS_SECONDS,session,state provides=beginSyncAttempt,clearRetryTimers,drainQueuedOperation,finishSyncAttempt,scheduleRetry
export function installSyncAttempt(ctx) {
  const { session, RETRY_DELAYS_SECONDS } = ctx;
  const S = ctx.state;
function beginSyncAttempt({ background = false } = {}) {
  if (S.syncing) return null;
  S.syncing = true;
  S.operationGeneration += 1;
  S.activeOperationGeneration = S.operationGeneration;
  S.syncActivity = { kind: 'syncing', background };
  ctx.render();
  return S.activeOperationGeneration;
}
function finishSyncAttempt(generation) {
  // A stale completion must never clear a newer operation.
  // Single-flight queueing below should prevent overlap, and
  // this generation guard makes the terminal state race-proof
  // even if a future caller starts work from a timer/event.
  if (generation && generation !== S.activeOperationGeneration) return false;
  S.syncing = false;
  S.activeOperationGeneration = 0;
  // Every completed attempt settles. In particular conflict
  // resolution used to leave activity='syncing' after its
  // finally re-enabled Sync now, so the pill said Syncing
  // forever even though no await was still running.
  S.syncActivity = settleSyncActivity(S.syncActivity);
  return true;
}
function drainQueuedOperation() {
  if (S.syncing) return;
  // Quarantine resolution is serialized against sync AND
  // mirror: it runs only when neither is in flight in this
  // tab (the operation lock serializes it against other tabs),
  // so it can never rewrite state an in-flight operation is
  // still about to ctx.persist.
  if (S.queuedQuarantineResolution) {
    if (S.mirrorRunning) return;
    const resolution = S.queuedQuarantineResolution;
    S.queuedQuarantineResolution = null;
    void resolution();
    return;
  }
  if (S.quarantineResolving) return;
  if (S.queuedExplicitOperations.length) {
    void S.queuedExplicitOperations.shift()();
    return;
  }
  if (S.queuedResolvePage) {
    const page = S.queuedResolvePage;
    S.queuedResolvePage = null;
    void ctx.resolve(page);
    return;
  }
  if (S.queuedSyncTrigger) {
    // A scheduled resolution retry owns the next slot; a queued
    // auto/online sync must not cancel it and rediscover the
    // conflict. Manual Sync now may supersede explicitly.
    if (S.syncActivity?.kind === 'retrying' && S.queuedSyncTrigger !== 'manual') return;
    const trigger = S.queuedSyncTrigger;
    S.queuedSyncTrigger = null;
    if (trigger === 'auto' && !shouldScheduleAutoSync(session.reviewState())) {
      ctx.render();
      return;
    }
    void ctx.syncNow({ trigger });
  }
}
function clearRetryTimers() {
  clearTimeout(S.retryTimer);
  clearInterval(S.retryCountdownTimer);
  S.retryTimer = null;
  S.retryCountdownTimer = null;
}
function scheduleRetry(error, retryAction = null, { allowRetry = true } = {}) {
  clearRetryTimers();
  if (!navigator.onLine) {
    S.syncActivity = { kind: 'offline' };
    return;
  }
  const retryable = error?.retryable === true || error?.status === 0
    || [408, 429, 500, 502, 503, 504].includes(error?.status);
  if (!allowRetry || !S.settings.autoSync || !retryable || S.retryAttempt >= RETRY_DELAYS_SECONDS.length) {
    S.syncActivity = { kind: 'failed' };
    return;
  }
  const delaySeconds = RETRY_DELAYS_SECONDS[S.retryAttempt];
  S.retryAttempt += 1;
  S.retryAt = Date.now() + delaySeconds * 1000;
  S.syncActivity = { kind: 'retrying', retryInSeconds: delaySeconds };
  S.retryCountdownTimer = setInterval(() => { ctx.renderSyncState(); }, 1000);
  S.retryTimer = setTimeout(() => {
    clearRetryTimers();
    if (retryAction) void retryAction();
    else void ctx.syncNow({ trigger: 'retry' });
  }, delaySeconds * 1000);
}

  Object.assign(ctx, {
    beginSyncAttempt, clearRetryTimers, drainQueuedOperation,
    finishSyncAttempt, scheduleRetry,
  });
}
