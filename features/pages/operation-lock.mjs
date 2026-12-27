// PIXIE features/pages: one sync operation across tabs.
//
// The in-page single-flight queue cannot stop two open tabs from
// overlapping sync/resolution or repeating an auto no-change
// sync. Web Locks provide the cross-tab exclusive slot when
// available. Explicit work waits for the slot; coalescable auto
// work returns without running when another tab already owns it.
// Without Web Locks the action still runs (the in-page queue and
// conditional writes remain the safety boundary).
//
// The lock also tracks operations started in this tab. Background
// work (deferred acknowledgement, unknown-tag refresh) uses
// runBackground: it never queues behind an operation this same
// tab already started, because that operation may be awaiting
// the background result (a clean Pull awaiting the ack, an
// explicit tag refresh queued behind the background refresh) and
// queueing would deadlock. It coalesces instead and the caller
// retries after the foreground operation settles; the debt /
// pending marker that scheduled it is preserved meanwhile. When
// only another tab holds the slot, background work waits its
// turn like explicit work.
export function createOperationLock(lockManager = globalThis.navigator?.locks) {
  let localActive = 0;
  async function run(action, { coalesce = false } = {}) {
    localActive += 1;
    try {
      if (!lockManager?.request) return { status: 'ran', value: await action() };
      let ran = false;
      const value = await lockManager.request(
        'pixie.sync-operation',
        coalesce ? { mode: 'exclusive', ifAvailable: true } : { mode: 'exclusive' },
        async (lock) => {
          if (!lock) return null;
          ran = true;
          return action();
        },
      );
      return ran ? { status: 'ran', value } : { status: 'coalesced', value: null };
    } finally {
      localActive -= 1;
    }
  }
  return {
    run,
    runBackground(action) {
      if (localActive > 0) {
        return Promise.resolve({ status: 'coalesced', value: null });
      }
      return run(action);
    },
    localActive: () => localActive,
  };
}

// Guarded operation runner: the account gate is rechecked
// INSIDE the operation lock, immediately before the action runs.
// Checking before acquiring the lock proved nothing about the
// account signed in by the time a queued operation actually
// started: another tab could switch accounts (or a quarantine
// could be resolved against old state) while this tab waited.
// Every cloud operation -- sync, push, resolution, mirror,
// automation, tag work, connect/verify, and the background
// acknowledgement/tag refresh -- goes through here, so none of
// them can escape the gate or the lock. Quarantine resolution
// itself uses runLocked (lock only): it is the explicit choice
// the gate is waiting for, serialized against sync/mirror so it
// cannot rewrite state an in-flight operation is still using.
export function createGuardedOperationRunner({ operationLock, ensureAccounts } = {}) {
  if (!operationLock?.run) throw new Error('guarded runner requires an operation lock');
  if (typeof ensureAccounts !== 'function') {
    throw new Error('guarded runner requires an account gate');
  }
  return {
    run(action, { coalesce = false, providers = ['microsoft'] } = {}) {
      return operationLock.run(async () => {
        await ensureAccounts(providers);
        return action();
      }, { coalesce });
    },
    runBackground(action, { providers = ['microsoft'] } = {}) {
      const guarded = async () => {
        await ensureAccounts(providers);
        return action();
      };
      return operationLock.runBackground
        ? operationLock.runBackground(guarded)
        : operationLock.run(guarded, { coalesce: true });
    },
    runLocked(action, { coalesce = false } = {}) {
      return operationLock.run(action, { coalesce });
    },
    localActive: () => operationLock.localActive?.() ?? 0,
  };
}
