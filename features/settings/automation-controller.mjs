// PIXIE features/settings: weekly automation controller.
//
// Owns the run/queue/retry state machine around the lifecycle
// action so the handled marker is recorded when the work
// actually settles -- including when the run queued behind an
// in-flight sync and only executes after that sync finishes.
// Previously the queued run's result went nowhere: the marker
// was never recorded, the throttle suppressed the immediate
// retry, and an idle tab never woke itself to retry a blocked
// or failed run. Now:
//   - a due run queues at most once per due instant;
//   - completion (queued or direct) records handledFor only for
//     a completed run, with the recorded-at instant, and keeps
//     blocked/failed runs due;
//   - every settle and every early return schedules the idle
//     timer: catch-up shortly after open, retry exactly when
//     the five-minute throttle expires, otherwise next Friday.
import {
  AUTOMATION_RETRY_MS, automationDue, automationTimerDelay,
} from './settings-model.mjs';

export function createAutomationController({
  isEnabled,
  isSignedIn,
  isOnline,
  getState,
  setState,
  execute,
  describeResult,
  runLifecycle,
  onSettled = () => {},
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let timer = null;
  let lastAttemptAt = 0;
  let queuedFor = null; // due instant with a run queued/running

  function schedule() {
    clearTimer(timer);
    timer = null;
    if (!isEnabled()) return;
    const state = getState();
    const delay = automationTimerDelay({
      now: now(),
      handledFor: state.handledFor,
      handledRecordedAt: state.handledRecordedAt ?? null,
      lastAttemptAt,
      queued: queuedFor !== null,
    });
    if (delay === null) return;
    timer = setTimer(() => { void run(); }, delay);
  }

  async function run({ force = false, trigger = 'auto' } = {}) {
    const state = getState();
    const due = automationDue({
      now: new Date(now()),
      handledFor: state.handledFor,
      handledRecordedAt: state.handledRecordedAt ?? null,
    });
    if (!force && (!isEnabled() || !due.due)) {
      schedule();
      return null;
    }
    if (queuedFor !== null) return null; // one queued/running run at a time
    if (!force && now() - lastAttemptAt < AUTOMATION_RETRY_MS
      && lastAttemptAt > 0) {
      // Throttled: wake exactly when the throttle expires, even
      // if this tab then sits idle with no focus/online event.
      schedule();
      return null;
    }
    if (!force && (!isSignedIn() || !isOnline())) {
      schedule();
      return null;
    }
    lastAttemptAt = now();
    queuedFor = due.dueAt;
    const enabledAtStart = isEnabled();
    let settled = false;
    const settle = (result, error) => {
      if (settled) return;
      settled = true;
      queuedFor = null;
      const current = getState();
      const completed = Boolean(result) && result.status === 'completed';
      setState({
        // Blocked/partial/failed is not handled: the next idle
        // retry (or open/online/focus) runs it again, and the
        // snapshot step skips itself when this week's snapshot
        // already landed inside its window.
        handledFor: completed && enabledAtStart
          ? due.dueAt : current.handledFor,
        handledRecordedAt: completed && enabledAtStart
          ? new Date(now()).toISOString()
          : (current.handledRecordedAt ?? null),
        lastRunAt: new Date(now()).toISOString(),
        lastStatus: result
          ? describeResult(result)
          : `Automation failed (${error?.code ?? 'error'}); it retries while this tab stays open and on next open/online.`,
      });
      onSettled(result, error);
      schedule();
    };
    try {
      const result = await runLifecycle(
        () => execute({ dueAt: due.dueAt, force }),
        { trigger, onSettled: settle },
      );
      // Direct (unqueued) completion: runLifecycle also reports
      // through onSettled; settle() is idempotent, and a queued
      // run returns null here while its later completion still
      // records the marker through the callback.
      if (result) settle(result, null);
      // A null result with queuedFor still set means the run is
      // queued behind other work; its onSettled records the
      // marker when it actually executes. runLifecycle must
      // call onSettled exactly once, including not-started.
      return result;
    } catch (error) {
      settle(null, error);
      return null;
    }
  }

  return {
    run,
    schedule,
    queuedFor: () => queuedFor,
    lastAttemptAt: () => lastAttemptAt,
    dispose() { clearTimer(timer); timer = null; },
  };
}
