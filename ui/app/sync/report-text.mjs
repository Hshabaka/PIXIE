// PIXIE ui/app/sync/report-text: the sentence a finished sync leaves in
// Diagnostics. Pure: it takes the run's numbers and status and returns the
// words, so the run file stays about running.
export function syncReportText({
  result, pull, pushTimings, ledger, tagRefreshWarning, appliedOp,
}) {
  const t = pull.timings ?? {};
  const pr = pull.requests ?? {};
  return `Last sync: ${result.durationMs} ms total = Pull+guard phase ${result.timings.phase1Ms ?? result.timings.pullMs} ` +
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
    (tagRefreshWarning ? `${tagRefreshWarning} ` : '') +
    (pull.watermarkCheck?.checked
      ? `Delete/restore operation check: watermark ${pull.watermarkCheck.watermark}. `
      : result.postPushWatermark?.scheduled
        ? 'Delete/restore acknowledgement continuing in background. '
        : pull.deferredWatermarkCheck
          ? 'Delete/restore operation check deferred to a later clean sync. ' : '') +
    (pull.warning ? `${pull.warning} ` : '') +
    `Applied delete/restore operation ${appliedOp}.`;
}
