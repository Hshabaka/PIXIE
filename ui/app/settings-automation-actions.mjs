// PIXIE ui/app/settings-automation-actions: Automation controller wiring and result description.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.
import { createAutomationController } from '../../features/settings/automation-controller.mjs';
import { deviceLabel } from '../../features/pages/device-label.mjs';

// ctx-contract: requires=describe,deviceId,el,isSignedIn,lifecycleAction,persist,render,session,state install-requires=describe,deviceId,el,isSignedIn,session,state provides=automation,runAutomation,scheduleAutomationTimer
export function installSettingsAutomationActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
function describeAutomation(result) {
  const snapshotText = result.snapshot
    ? `Snapshot created and read back through operation #${result.snapshot.snapshot.throughSeq}.`
    : result.snapshotSkipped
      ? 'Snapshot already landed for this week; no duplicate created.'
      : 'Weekly snapshot off.';
  const cleanupText = !result.cleanup
    ? 'Cleanup off.'
    : result.cleanup.status === 'blocked'
      ? `Cleanup blocked safely: snapshot covers through #${result.cleanup.blockers.snapshotSeq}, latest operation #${result.cleanup.blockers.latestSeq}` +
        (result.cleanup.blockers.lagging.length
          ? `; lagging active device(s): ${result.cleanup.blockers.lagging.map((d) => `${deviceLabel(d)} applied op ${d.appliedOp}`).join(', ')}`
          : '') + '. It retries on next open/online.'
      : result.cleanup.status === 'nothing'
        ? 'Cleanup: deletion log already empty.'
        : `Cleanup ${result.cleanup.status}: removed operation(s) ${result.cleanup.cleanedSeqs.map((seq) => `#${seq}`).join(', ') || 'none'}` +
          (result.cleanup.remainingSeqs.length
            ? `; remaining ${result.cleanup.remainingSeqs.map((seq) => `#${seq}`).join(', ')}` : '') + '.';
  const retentionText = !result.retention
    ? 'Retention off.'
    : `Retention ${result.retention.status}: removed ${result.retention.removed.length} old snapshot(s), kept ${result.retention.keep.length}` +
      (result.retention.protectedThroughSeq
        ? `; snapshot covering incomplete deletion through #${result.retention.protectedThroughSeq} kept` : '') + '.';
  return `${snapshotText} ${cleanupText} ${retentionText}`;
}

// Automation controller: handled marker is recorded when the
// run actually settles, including queued-behind-sync runs;
// blocked/failed runs stay due and the idle timer wakes this
// tab when the retry throttle expires.
const automation = createAutomationController({
  isEnabled: () => S.settings.weeklySnapshot,
  isSignedIn,
  isOnline: () => navigator.onLine,
  getState: () => S.automationState,
  setState: (state) => { S.automationState = state; },
  describeResult: describeAutomation,
  execute: async ({ dueAt, force }) => {
    const outcome = await session.runAutomation({
      dueAt,
      forceSnapshot: force,
      weeklySnapshot: S.settings.weeklySnapshot,
      cleanupAfterSnapshot: S.settings.cleanupAfterSnapshot,
      snapshotRetention: S.settings.snapshotRetention,
    });
    for (const id of outcome.cleanup?.removedPageIds ?? []) {
      const page = session.getLocal(id);
      if (page && !session.isDirty(page)) session.markAbsent(page);
    }
    return outcome;
  },
  runLifecycle: (action, { trigger, onSettled }) => ctx.lifecycleAction(
    'Automation', 'automation', action, describeAutomation,
    (outcome) => ({
      writes: (outcome.snapshot ? 1 : 0)
        + (outcome.cleanup?.cleanedSeqs.length ?? 0)
        + (outcome.cleanup?.removedPageIds.length ?? 0)
        + (outcome.retention?.removed.length ?? 0),
      reads: outcome.retention?.keep.length ?? 0,
    }),
    { statusId: 'automation-status', trigger, onSettled },
  ),
  onSettled: () => {
    S.automationLiveStatus = '';
    ctx.persist();
    ctx.render();
  },
});
const runAutomation = (options) => automation.run(options);
const scheduleAutomationTimer = () => automation.schedule();

  ctx.automation = automation;
  Object.assign(ctx, { runAutomation, scheduleAutomationTimer });
}
