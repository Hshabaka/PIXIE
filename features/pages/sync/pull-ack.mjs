// PIXIE features/pages/sync/pull-ack: the acknowledgement decision at the end
// of a Pull. A clean Pull acknowledges; a held or conflicting lifecycle signal
// refreshes the sequence cache but never acknowledges; a failure keeps the debt
// and names it instead of failing the whole Pull. Nothing here reads pages.
import { resolveWatermark } from './pull-watermark.mjs';

function warning(previous, error, label) {
  return [previous, `${label}: ${error.message}`].filter(Boolean).join(' ');
}

const OPERATION_CHECK = 'Delete/restore operation check is still pending and will retry';

// A background ack from the previous edit sync may already be paying this debt;
// await it rather than reading trash/ again. If it skipped or failed, the debt
// remains and the inline path retries it in this clean Pull.
async function awaitBackgroundAck(ctx, S) {
  if (!S.ackPromise) return null;
  const ack = await S.ackPromise;
  if (ctx.acknowledgementDebt()) return null;
  return {
    deferred: true, checked: true, background: true,
    watermark: ack?.watermark ?? S.appliedOp,
    advanced: ack?.advanced ?? false,
  };
}

// Clean Pull that still owes a check: acknowledge against the watermark, with
// the presence identity and refresh settled first so the card is current.
async function acknowledge(ctx, S, { watermarkPromise, deferredBefore }) {
  const beforeAppliedOp = S.appliedOp;
  const watermark = await resolveWatermark(ctx, watermarkPromise);
  S.sequenceRefreshNeeded = false;
  if (S.presenceIdentityPromise) await S.presenceIdentityPromise;
  if (S.presenceRefreshPromise) {
    const refreshed = await S.presenceRefreshPromise;
    if (refreshed?.error) throw refreshed.error;
  }
  if (!S.ownActive) throw new Error('this device is deactivated; acknowledgement deferred');
  await ctx.syncPresence({
    knownWatermark: watermark, knownExisting: S.ownCard ?? undefined,
  });
  S.deferredWatermarkCheck = false;
  return {
    deferred: deferredBefore, checked: true, watermark, advanced: S.appliedOp > beforeAppliedOp,
  };
}

export async function settleAcknowledgement(ctx, S, {
  clean, lifecycleNeeded, deferredBefore, pulled, watermarkPromise, nameChanged,
}) {
  let phase = performance.now();
  let watermarkMs = 0;
  let presenceMs = 0;
  let pendingWarning = '';
  let watermarkCheck = {
    deferred: deferredBefore, checked: false, watermark: null, advanced: false,
  };
  if (clean && S.ackPromise && !lifecycleNeeded) {
    const settled = await awaitBackgroundAck(ctx, S);
    if (settled) watermarkCheck = settled;
  }
  if (clean && (lifecycleNeeded || (deferredBefore && !pulled.length)) && !watermarkCheck.checked) {
    phase = performance.now();
    try {
      watermarkCheck = await acknowledge(ctx, S, { watermarkPromise, deferredBefore });
    } catch (error) {
      // Page content already landed; keep the debt and name the failure instead
      // of failing the whole Pull or acking.
      S.deferredWatermarkCheck = true;
      pendingWarning = warning(pendingWarning, error, OPERATION_CHECK);
      watermarkCheck = { ...watermarkCheck, failed: true };
    }
    watermarkMs = Math.round(performance.now() - phase);
  } else if (lifecycleNeeded) {
    phase = performance.now();
    try {
      const watermark = await resolveWatermark(ctx, watermarkPromise);
      S.sequenceRefreshNeeded = false;
      S.deferredWatermarkCheck = true;
      watermarkCheck = {
        deferred: true, checked: true, watermark, advanced: false, sequenceRefreshed: true,
      };
    } catch (error) {
      S.deferredWatermarkCheck = true;
      pendingWarning = warning(pendingWarning, error, OPERATION_CHECK);
      watermarkCheck = { ...watermarkCheck, deferred: true, failed: true };
    }
    watermarkMs = Math.round(performance.now() - phase);
  } else if (!S.presenceKnown) {
    phase = performance.now();
    await ctx.ensureOwnPresence();
    presenceMs = Math.round(performance.now() - phase);
  } else if (nameChanged && clean) {
    phase = performance.now();
    await ctx.syncPresence();
    presenceMs = Math.round(performance.now() - phase);
  }
  return { watermarkCheck, pendingWarning, watermarkMs, presenceMs };
}
