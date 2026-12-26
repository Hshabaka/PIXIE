// PIXIE features/pages: one sync operation across tabs.
//
// The in-page single-flight queue cannot stop two open tabs from
// overlapping sync/resolution or repeating an auto no-change
// sync. Web Locks provide the cross-tab exclusive slot when
// available. Explicit work waits for the slot; coalescable auto
// work returns without running when another tab already owns it.
// Without Web Locks the action still runs (the in-page queue and
// conditional writes remain the safety boundary).
export function createOperationLock(lockManager = globalThis.navigator?.locks) {
  return {
    async run(action, { coalesce = false } = {}) {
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
    },
  };
}
