// PIXIE ui/app/settings-advanced-actions: Advanced tab manual snapshot/cleanup maintenance; removable with the Advanced tab.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.

export function installSettingsAdvancedActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
el.snapshot.addEventListener('click', () => {
  void ctx.lifecycleAction('Snapshot', 'snapshot',
    () => session.createSnapshot(),
    (result) => {
      ctx.renderDevices({
        ...result.devices,
        snapshots: [...(result.devices.snapshots ?? []), result],
      });
      return `Snapshot created and read back from OneDrive: ${result.path}\n` +
        `Latest snapshot covers operations through #${result.snapshot.throughSeq}. ` +
        'Weekly automation is in Settings > Automation.';
    },
    () => ({ writes: 1, reads: 1 }));
});
el.cleanup.addEventListener('click', () => {
  void ctx.lifecycleAction('Cleanup', 'cleanup',
    async () => {
      if (!globalThis.confirm('Clean up only operations every active device applied, with a snapshot covering them?')) {
        return { status: 'cancelled', cleanedSeqs: [], remainingSeqs: [], removedPageIds: [], durationMs: 0, requests: { graphRequests: 0, ledger: [] } };
      }
      const result = await session.cleanup();
      for (const id of result.removedPageIds) {
        const page = session.getLocal(id);
        if (page && !session.isDirty(page)) session.markAbsent(page);
      }
      if (S.lastDevices) {
        ctx.renderDevices({
          ...S.lastDevices,
          operations: S.lastDevices.operations.filter((op) => result.remainingSeqs.includes(op.seq)),
        });
      }
      return result;
    },
    (result) => result.status === 'cancelled'
      ? 'Cleanup cancelled. Nothing was removed.'
      : result.status === 'nothing'
        ? 'Cleanup: deletion log is already empty. Nothing was removed.'
        : result.status === 'blocked'
          ? `Cleanup blocked safely: snapshot covers through #${result.blockers.snapshotSeq}, ` +
            `latest operation #${result.blockers.latestSeq}` +
            (result.blockers.lagging.length
              ? `; lagging active device(s): ${result.blockers.lagging.map((d) => `${d.name} applied op ${d.appliedOp}`).join(', ')}`
              : '') +
            '. Nothing was removed.'
          : `Cleanup ${result.status}: removed operation(s) ${result.cleanedSeqs.map((seq) => `#${seq}`).join(', ')}` +
            (result.remainingSeqs.length ? `; remaining ${result.remainingSeqs.map((seq) => `#${seq}`).join(', ')}` : '') + '.',
    (result) => ({
      writes: result.cleanedSeqs.length + result.removedPageIds.length,
      reads: result.remainingSeqs.length,
    }));
});
  Object.assign(ctx, {  });
}
