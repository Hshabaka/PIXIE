// PIXIE ui/app/sync-operations: Auto-sync scheduling, outline actions, mirror, sync/push/conflict resolution and their event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { planOutlineAction } from '../../features/pages/outline-actions.mjs';

import { shouldScheduleAutoSync } from '../../features/pages/sync-status.mjs';

import { failureSummary, summarizeLedger } from '../../features/pages/sync-history.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installSyncOperations(ctx) {
  const { el, session, store, auth, dropboxAuth, dropboxStore, normalizeMirrorState, createMirror, isSignedIn, describe } = ctx;
  const S = ctx.state;
function scheduleAutoSync() {
  clearTimeout(S.syncTimer);
  if (S.settings.autoSync && isSignedIn()) {
    if (!navigator.onLine) {
      S.syncActivity = { kind: 'offline' };
    } else if (shouldScheduleAutoSync(session.reviewState())) {
      ctx.clearRetryTimers();
      if (S.syncActivity?.kind === 'retrying' || S.syncActivity?.kind === 'failed') S.syncActivity = null;
      S.syncTimer = setTimeout(
        () => { void syncNow({ trigger: 'auto' }); },
        S.settings.syncDebounceSeconds * 1000,
      );
    }
    // Conflict/held dirty work is preserved for its explicit
    // on-screen choice. Scheduling it again would oscillate
    // Conflict <-> Syncing and flicker/rebuild on mobile.
  }
}
function saveLocal({ schedule = true } = {}) {
  const page = ctx.currentEditedPage();
  if (page) session.setLocal(page);
  ctx.persist();
  if (schedule) scheduleAutoSync();
  else clearTimeout(S.syncTimer);
  ctx.render();
}
function applyOutlineAction(pageId, action, argument) {
  if (action === 'move' && argument === undefined) {
    S.outlinePanel = S.outlinePanel === 'move' ? null : 'move';
    ctx.render();
    return;
  }
  if (action === 'tag' && argument === undefined) {
    S.outlinePanel = S.outlinePanel === 'tag' ? null : 'tag';
    ctx.render();
    return;
  }
  // Flush a pending editor save first so structural planning
  // and tag toggles never overwrite typed-but-unsaved fields.
  clearTimeout(S.saveTimer);
  const edited = ctx.currentEditedPage();
  if (edited) session.setLocal(edited);
  const plan = planOutlineAction(
    session.listLocal(), pageId, action, argument, session.listTags());
  if (!plan) { ctx.render(); return; }
  S.selectedId = pageId;
  if (plan.delete) {
    const page = session.getLocal(pageId);
    S.outlineSelectedId = null;
    S.outlinePanel = null;
    if (S.focusedPageId === pageId) S.focusedPageId = null;
    if (page) session.deletePage(page);
    ctx.persist();
    ctx.render();
    if (isSignedIn()) void pushSelected(session.getLocal(pageId));
    return;
  }
  for (const update of plan.updates) session.setLocal(update);
  if (action === 'move') S.outlinePanel = null;
  ctx.persist();
  scheduleAutoSync();
  ctx.render();
}
function scheduleSave() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => saveLocal(), 250);
}

async function mirrorInBackground({ explicit = false } = {}) {
  // Mirror now is independent of the mirror-after-sync setting.
  // Automatic mirrors coalesce behind other work; an explicit
  // press queues visibly and always runs once signed in.
  if ((!explicit && !S.settings.mirrorAfterSync) || !dropboxAuth.isSignedIn()) return;
  if (S.quarantineResolving) {
    if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror is paused while the account choice is applied.';
    return;
  }
  if (S.mirrorRunning) {
    if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror is already running.';
    return;
  }
  S.mirrorRunning = true;
  if (explicit) el['dropbox-status'].textContent = 'Dropbox mirror running...';
  ctx.render();
  try {
    const locked = await ctx.guardedOperationRun(async () => {
      await dropboxStore.ensureLayout();
      return createMirror({ source: store, target: dropboxStore, state: S.mirrorState }).run();
    }, { coalesce: !explicit }, ['microsoft', 'dropbox']);
    if (locked.status === 'coalesced') return;
    const result = locked.value;
    S.mirrorState = normalizeMirrorState(result.state);
    ctx.persist();
    el['dropbox-status'].textContent =
      `Dropbox mirror updated: ${result.metrics.copied} copied, ${result.metrics.removed} removed, ${result.metrics.unchanged} unchanged. OneDrive remains the reference.`;
  } catch (error) {
    // Partial progress is real progress: ctx.persist the recorded
    // revision pairs so the next Mirror now resumes instead of
    // recopying what already landed in Dropbox.
    if (error?.state) {
      S.mirrorState = normalizeMirrorState(error.state);
      ctx.persist();
    }
    const progress = error?.metrics
      ? ` Progress kept: ${error.metrics.copied} copied, ${error.metrics.removed} removed, ${error.metrics.unchanged} unchanged; Mirror now resumes.`
      : '';
    el['dropbox-status'].textContent = `Dropbox mirror failed; OneDrive sync is unaffected.${progress}\n${describe(error)}`;
  } finally {
    S.mirrorRunning = false;
    ctx.render();
    ctx.drainQueuedOperation();
  }
}

async function syncNow({ trigger = 'manual' } = {}) {
  if (!isSignedIn()) return;
  if (S.quarantineResolving) {
    S.queuedSyncTrigger = trigger;
    return;
  }
  if (S.syncing) {
    // Coalesce to one follow-up instead of overlapping the
    // active attempt and letting completions race on status,
    // diagnostics, and the shared session.
    S.queuedSyncTrigger = trigger;
    return;
  }
  if (!navigator.onLine) {
    S.syncActivity = { kind: 'offline' };
    ctx.persist();
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt({ background: trigger !== 'manual' });
  const started = performance.now();
  try {
    const locked = await ctx.guardedOperationRun(
      () => session.syncAll(), { coalesce: trigger === 'auto' },
    );
    if (locked.status === 'coalesced') {
      // Another tab owns the sync slot; its result is the
      // coalesced auto sync. Do not overwrite diagnostics or
      // history with a duplicate no-change attempt.
      S.syncActivity = null;
      return;
    }
    const result = locked.value;
    const pull = result.pull;
    const t = pull.timings ?? {};
    const pr = pull.requests ?? {};
    const pushTimings = result.pushes.map((push) => {
      const pt = push.timings ?? {};
      return `active ${pt.activeMs ?? 0} ∥ review ${pt.reviewMs ?? 0} (${push.reviewReason ?? 'fresh-review-read'}), write ${pt.writeMs ?? 0}, finish ${pt.finishMs ?? 0}`;
    }).join('; ') || 'none';
    const ledger = ctx.formatLedger(result.requests.ledger ?? []);
    ctx.setDiagnostics(
      `Last sync: ${result.durationMs} ms total = Pull+guard phase ${result.timings.phase1Ms ?? result.timings.pullMs} ` +
      `(Pull ${result.timings.pullMs}, active guard ${result.timings.activeMs ?? 0} overlapped, guard wait ${result.timings.activeWaitMs ?? 0}) ` +
      `+ Push ${result.timings.pushMs} + other ${result.timings.otherMs}. ` +
      `Pull detail: layout ${t.layoutMs ?? 0}, index ${t.indexMs ?? 0}, fetch ${t.fetchMs ?? 0}, ` +
      `presence ${t.presenceMs ?? 0}, watermark ${t.watermarkMs ?? 0}, pending ${t.pendingMs ?? 0}; ` +
      `Graph requests ${pr.graphRequests ?? 'n/a'} (children ${pr.childrenRequests ?? 'n/a'}, content reads ${pr.contentReads ?? 'n/a'}, writes ${pr.writes ?? 'n/a'}). ` +
      `Push detail: ${pushTimings}; Graph requests total ${result.requests.graphRequests ?? 'n/a'}, auth ${result.requests.authMs ?? 'n/a'} ms, Graph time ${result.requests.graphMs ?? 'n/a'} ms. ` +
      `Ledger: ${ledger}. ` +
      `Scoped pages index listed ${pull.metrics.listed}, fetched ${pull.metrics.fetched}, ` +
      `unchanged ${pull.metrics.unchanged}, held at Pull ${pull.held.length}, held remaining ${result.held.length}. ` +
      `Pushed ${result.pushed}; conflicts ${result.conflicts.length}; pending delete/restore records ${result.pendingOperations?.length ?? 0}. ` +
      (result.tagRefreshScheduled
        ? 'Tag definition refresh continuing in background; assignments are preserved. '
        : '') +
      (result.tagHeld?.length ? `Tag assignments held: ${result.tagHeld.length} (Settings > Tags). ` : '') +
      (result.tagUnknownIds?.length ? `Unknown tag id(s) preserved: ${result.tagUnknownIds.join(', ')}. ` : '') +
      (result.tagRefreshWarning ? `${result.tagRefreshWarning} ` : '') +
      (pull.watermarkCheck?.checked
        ? `Delete/restore operation check: watermark ${pull.watermarkCheck.watermark}. `
        : result.postPushWatermark?.scheduled
          ? 'Delete/restore acknowledgement continuing in background. '
          : pull.deferredWatermarkCheck
            ? 'Delete/restore operation check deferred to a later clean sync. ' : '') +
      (pull.warning ? `${pull.warning} ` : '') +
      `Applied delete/restore operation ${session.status().appliedOp}.`,
    );
    ctx.recordSyncHistory({
      trigger, outcome: result.pendingOperations?.length || result.tagRefreshWarning ? 'held' : 'synced', totalMs: result.durationMs,
      pushed: result.pushed, fetched: pull.metrics.fetched,
      held: result.held.length, conflicts: result.conflicts.length,
      ledger: summarizeLedger(result.requests.ledger ?? []),
    });
    if (!S.settings.deviceName && session.status().ownName) {
      S.settings = normalizeSettings({ ...S.settings, deviceName: session.status().ownName });
    }
    S.retryAttempt = 0;
    S.syncActivity = null; // pill re-derives from current state
    ctx.persist();
    if (session.status().tagRefreshPending) {
      void session.whenTagsRefreshed().then((tagResult) => {
        if (tagResult?.warning) {
          ctx.setDiagnostics(`${S.lastMetrics} ${tagResult.warning} It will retry on the next sync.`);
        }
        ctx.persist(); ctx.render();
      });
    }
    if (session.status().ackPending) {
      // Background acknowledgement landed after this sync
      // reported: ctx.persist the cleared debt/appliedOp and show
      // it. If the app closes first, the persisted debt is
      // repaid by a later clean sync.
      void session.whenAcknowledged().then(() => { ctx.persist(); ctx.render(); });
    }
    void mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Last sync', error, started));
    ctx.recordSyncHistory({
      trigger, outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    ctx.scheduleRetry(error);
    ctx.persist();
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    if (settled && !S.queuedResolvePage && !S.queuedSyncTrigger
      && !S.syncActivity && S.settings.autoSync && isSignedIn() && navigator.onLine
      && shouldScheduleAutoSync(session.reviewState())) {
      clearTimeout(S.syncTimer);
      S.syncTimer = setTimeout(
        () => { void syncNow({ trigger: 'auto' }); },
        S.settings.syncDebounceSeconds * 1000,
      );
    }
    ctx.render();
    if (settled) ctx.drainQueuedOperation();
  }
}

async function pushSelected(pageOverride = null) {
  const page = pageOverride ?? ctx.currentEditedPage();
  if (!page) return;
  session.setLocal(page);
  ctx.persist();
  if (S.syncing || S.quarantineResolving) {
    S.queuedSyncTrigger = 'manual';
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt();
  const started = performance.now();
  try {
    const result = (await ctx.guardedOperationRun(() => session.pushPage(page))).value;
    const pt = result.timings ?? {};
    ctx.setDiagnostics(
      `Last page Push: ${result.durationMs} ms (layout ${pt.layoutMs ?? 0}, active ${pt.activeMs ?? 0} ∥ review ${pt.reviewMs ?? 0} (${result.reviewReason ?? 'fresh-review-read'}), write ${pt.writeMs ?? 0}, finish ${pt.finishMs ?? 0}); status ${result.status}; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}. ` +
      `applied operation ${result.appliedOp}.${result.warning ? `\n${result.warning}` : ''}`,
    );
    // Explicit Push/Delete/Restore is a sync attempt too: it
    // belongs in Recent syncs with its ledger, not only in the
    // latest Diagnostics text the next sync overwrites.
    ctx.recordSyncHistory({
      trigger: 'manual',
      outcome: ['pending-operation', 'held'].includes(result.status) ? 'held'
        : result.status === 'conflict' ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: (['conflict', 'pending-operation', 'held'].includes(result.status) ? 0 : 1)
        + (result.reparented ?? 0), fetched: 0,
      held: session.reviewState().held.length,
      conflicts: result.status === 'conflict' ? 1 : 0,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    if (!S.settings.deviceName && result.ownName) {
      S.settings = normalizeSettings({ ...S.settings, deviceName: result.ownName });
    }
    S.retryAttempt = 0;
    S.syncActivity = null;
    void mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Last page Push', error, started));
    ctx.recordSyncHistory({
      trigger: 'manual', outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    ctx.scheduleRetry(error);
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    ctx.persist();
    ctx.render();
    if (settled) ctx.drainQueuedOperation();
  }
}

el['focused-back'].addEventListener('click', () => {
  S.focusedPageId = null;
  ctx.render();
});
el['user-menu-button'].addEventListener('click', (event) => {
  event.stopPropagation();
  S.userMenuOpen = !S.userMenuOpen;
  ctx.renderViewChrome();
});
el['user-menu'].addEventListener('click', (event) => event.stopPropagation());
document.querySelector('.user-menu-wrap').addEventListener('focusout', (event) => {
  if (!S.userMenuOpen || event.currentTarget.contains(event.relatedTarget)) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
});
document.addEventListener('click', (event) => {
  if (!S.userMenuOpen || event.target.closest?.('.user-menu-wrap')) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !S.userMenuOpen) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
  el['user-menu-button'].focus();
});
el['open-settings'].addEventListener('click', () => {
  S.activeView = 'settings';
  S.userMenuOpen = false;
  // Signature-stable, so this is cheap; it guarantees the
  // left tabs exist even if an earlier full ctx.render stopped
  // before Settings, instead of showing offset content with
  // an empty rail. Still independent of sync state.
  ctx.renderSettings();
  document.querySelector(`#settings-tab-${S.activeSection}`)?.focus();
});
el['close-settings'].addEventListener('click', () => {
  S.activeView = 'home';
  ctx.renderViewChrome();
  el['user-menu-button'].focus();
});

el['page-title'].addEventListener('input', scheduleSave);
el['page-text'].addEventListener('input', scheduleSave);
el['page-date'].addEventListener('change', scheduleSave);
el['page-reminder'].addEventListener('change', scheduleSave);
el['sync-now'].addEventListener('click', () => { void syncNow(); });

async function resolve(page) {
  if (!page) return;
  if (S.syncing || S.quarantineResolving) {
    // Preserve the explicit final choice and run it as the
    // next single-flight operation. Live overlap let an auto
    // sync fail after resolution succeeded and overwrite the
    // terminal status with Syncing/retrying.
    S.queuedResolvePage = page;
    ctx.render();
    return;
  }
  ctx.clearRetryTimers();
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt();
  const started = performance.now();
  try {
    const result = (await ctx.guardedOperationRun(() => session.resolvePage(page))).value;
    ctx.setDiagnostics(
      `Conflict resolution: ${result.durationMs} ms; status ${result.status}; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}.`,
    );
    ctx.recordSyncHistory({
      trigger: 'manual',
      outcome: ['pending-operation', 'held', 'conflict'].includes(result.status) ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: (['conflict', 'pending-operation', 'held'].includes(result.status) ? 0 : 1)
        + (result.reparented ?? 0), fetched: 0,
      held: session.reviewState().held.length,
      conflicts: result.status === 'conflict' ? 1 : 0,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    S.retryAttempt = 0;
    S.syncActivity = null;
    void mirrorInBackground();
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics('Conflict resolution', error, started));
    ctx.recordSyncHistory({
      trigger: 'manual', outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: error?.syncDiagnostics?.held?.length ?? 0,
      conflicts: error?.syncDiagnostics?.conflicts?.length ?? 0,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    // Retry the explicit resolution itself, preserving the
    // chosen final page, instead of a generic sync that would
    // rediscover the same conflict from the stale base.
    ctx.scheduleRetry(error, () => resolve(page));
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    ctx.persist();
    ctx.render();
    if (settled) ctx.drainQueuedOperation();
  }
}
el['conflict-mine'].addEventListener('click', () => {
  const page = ctx.currentEditedPage();
  const conflict = page && session.conflictFor(page.id);
  if (conflict?.reason === 'tag-deleted') {
    const deletedIds = new Set(conflict.conflicts.map((item) => item.tagId));
    session.setLocal({
      ...page, tags: page.tags.filter((id) => !deletedIds.has(id)),
    });
    ctx.persist();
    void syncNow();
    return;
  }
  if (conflict && ['parent-cycle', 'missing-parent', 'deleted-parent'].includes(conflict.reason)) {
    session.setLocal({ ...page, parentId: null });
    ctx.persist();
    void syncNow();
    return;
  }
  void resolve(page);
});
el['conflict-cloud-use'].addEventListener('click', () => {
  const page = ctx.selectedPage();
  const conflict = page && session.conflictFor(page.id);
  if (conflict?.remote) void resolve(conflict.remote);
});
el['conflict-accept-delete'].addEventListener('click', () => {
  const page = ctx.currentEditedPage();
  if (page) void resolve({ ...page, deleted: true });
});

  Object.assign(ctx, { applyOutlineAction, mirrorInBackground, pushSelected, resolve, saveLocal, scheduleAutoSync, scheduleSave, syncNow });
}
