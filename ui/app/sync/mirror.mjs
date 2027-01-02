// PIXIE ui/app/sync/mirror: Dropbox backup-mirror trigger.
// Automatic mirrors coalesce; explicit Mirror now queues visibly.
// OneDrive remains the reference. Installed on shared ctx/S.

// ctx-contract: requires=createMirror,describe,drainQueuedOperation,dropboxAuth,dropboxStore,el,guardedOperationRun,normalizeMirrorState,persist,render,settleAutoSync,state,store install-requires=createMirror,describe,dropboxAuth,dropboxStore,el,normalizeMirrorState,state,store provides=mirrorInBackground
export function installSyncMirror(ctx) {
  const { el, store, dropboxAuth, dropboxStore, normalizeMirrorState, createMirror, describe } = ctx;
  const S = ctx.state;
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
    // Partial progress is real progress: persist the recorded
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
    ctx.settleAutoSync();
  }
}

  Object.assign(ctx, { mirrorInBackground });
}
