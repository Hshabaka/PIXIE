// PIXIE features/pages/sync/refresh-devices: the presence cards, operations and
// snapshots a Devices refresh reads, and the one presence write it may owe.
// A clean current device acknowledges the exact watermark it just read, with no
// extra requests; dirty, held, conflict or pending work keeps the old card so
// cleanup stays guarded. State is passed in.
// ctx-contract: requires=cleanForAcknowledgement,deviceId,deviceName,lifecycle,rememberCard,store,syncPresence install-requires=- provides=-
export async function refreshDevices(ctx, S) {
  await ctx.store.ensureLayout();
  const [cards, operations, snapshots] = await Promise.all([
    ctx.lifecycle.readPresenceCards(),
    ctx.lifecycle.readOperations(),
    ctx.lifecycle.readSnapshots(),
  ]);
  let own = cards.find((card) => card.deviceId === ctx.deviceId) ?? null;
  if (own) ctx.rememberCard(own);
  // readSnapshots content-verifies its highest entry, so this
  // coverage can be reused by a following cleanup.
  if (snapshots.length) {
    S.verifiedSnapshotSeq = Math.max(
      S.verifiedSnapshotSeq ?? 0, snapshots.at(-1).snapshot.throughSeq ?? 0,
    );
  }
  const requestedName = ctx.deviceName();
  const nameMismatch = own && requestedName && requestedName !== 'Unnamed device'
    && own.name !== requestedName;
  // Devices refresh already read operations, sequence, and
  // snapshots. A clean current device acknowledges that exact
  // watermark with no extra reads and a presence write only if
  // appliedOp advances. Dirty/held/conflict/pending work keeps
  // the old card, so cleanup stays guarded.
  const watermark = ctx.lifecycle.knownOperationWatermark({ operations, snapshots });
  const clean = ctx.cleanForAcknowledgement();
  const beforeAppliedOp = S.appliedOp;
  if (!own || nameMismatch || S.appliedOp > (own?.appliedOp ?? 0)
      || (clean && watermark > (own?.appliedOp ?? 0))) {
    own = clean
      ? await ctx.syncPresence({ knownWatermark: watermark, knownExisting: own })
      : await ctx.syncPresence({
        lastSyncAt: own ? null : new Date().toISOString(), knownExisting: own,
      });
    const index = cards.findIndex((card) => card.deviceId === ctx.deviceId);
    if (index >= 0) cards[index] = own; else cards.push(own);
    if (clean) S.deferredWatermarkCheck = false;
  } else if (clean) {
    S.deferredWatermarkCheck = false;
  }
  return {
    cards, operations, snapshots, appliedOp: S.appliedOp, ownActive: S.ownActive, ownName: S.ownName,
    watermarkCheck: {
      checked: true, watermark, advanced: S.appliedOp > beforeAppliedOp,
      deferred: S.deferredWatermarkCheck,
    },
    deferredWatermarkCheck: S.deferredWatermarkCheck,
  };
}
