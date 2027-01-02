// PIXIE features/pages/sync/version-guard: the old-build write
// fence in front of every upload. It reads the fence record (or
// raises it to this build), and blocks this build when the cloud
// already carries a newer one. Nothing here touches local pages,
// so a blocked device keeps every unsynced edit and can still Pull.
// Installed by sync-session.mjs on the shared ctx and S; it wraps
// the presence guard's requireActive so every upload path that
// already checks device activation checks the fence too.
import {
  FENCE_PATH, fenceDecision, parseFence, serializeFence,
} from '../../../core/version-fence.mjs';

// ctx-contract: requires=appVersion,deviceId,requireActive,state,store install-requires=requireActive,state provides=requireActive,requireCurrentVersion
export function installVersionGuard(ctx) {
  const S = ctx.state;
  // The build version cannot change without a reload, but the
  // floor can: another device may raise it while this tab stays
  // open for days. An allowed verdict therefore expires and is
  // re-read before a later upload (one scoped read a minute at
  // most, off the per-keystroke path); a blocked verdict stays
  // blocked without paying for a re-read, because only an
  // update (a reload) can change it.
  const FENCE_RECHECK_MS = 60_000;

  async function readFence() {
    const entry = await ctx.store.read(FENCE_PATH, { reason: 'version-fence-read' });
    if (!entry) return { fence: null, rev: null };
    return { fence: parseFence(entry.text), rev: entry.rev ?? null };
  }

  function blockedError(action) {
    return new Error(`This build (${ctx.appVersion}) is older than the version your cloud requires (${S.fenceFloor}), so ${action} is blocked. Update PIXIE on this device, then sync again. Your local edits are preserved.`);
  }

  async function requireCurrentVersion(action) {
    // The verdict covers the whole session: a blocked build stays
    // blocked on every later upload, not only the first one, and an
    // allowed build does not pay for the read again.
    if (S.fenceVerified && !S.fenceAllowed) throw blockedError(action);
    if (S.fenceVerified && S.fenceAllowed
      && Date.now() - (S.fenceVerifiedAt ?? 0) < FENCE_RECHECK_MS) return;
    if (!S.fenceCheckPromise) {
      S.fenceCheckPromise = (async () => {
        // Create or raise, then decide again: a concurrent device
        // may write between the read and the conditional write, and
        // the answer that matters is the record that won.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const { fence, rev } = await readFence();
          const decision = fenceDecision({ fence, appVersion: ctx.appVersion });
          if (decision === 'unreadable') {
            // A future or damaged fence record: never overwrite
            // it (that downgrades the floor) and never upload
            // past it. The message names the record, not a
            // version this build invented.
            throw new Error(`The version fence in your cloud (${fence.reason === 'future-schema' ? `schema ${fence.schema}, written by a newer PIXIE` : 'unreadable record'}) cannot be read by this build (${ctx.appVersion}), so ${action} is paused rather than risk lowering it. Update PIXIE on this device, then sync again. Your local edits are preserved.`);
          }
          if (decision === 'unknown') {
            // Unknown build version never locks a device out,
            // consistently: allowed on the first upload and
            // every later one (it previously flipped to a
            // blocked error naming an undefined floor).
            S.fenceVerified = true;
            S.fenceAllowed = true;
            S.fenceVerifiedAt = Date.now();
            return;
          }
          if (decision === 'blocked') {
            S.fenceVerified = true;
            S.fenceAllowed = false;
            S.fenceFloor = fence.minAppVersion;
            throw blockedError(action);
          }
          if (decision === 'current') {
            S.fenceVerified = true;
            S.fenceAllowed = true;
            S.fenceVerifiedAt = Date.now();
            return;
          }
          const text = serializeFence({
            minAppVersion: ctx.appVersion,
            deviceId: ctx.deviceId,
            at: new Date().toISOString(),
            extras: fence?.extras ?? {},
          });
          try {
            await ctx.store.write(FENCE_PATH, text, rev, { reason: 'version-fence-write' });
            S.fenceVerified = true;
            S.fenceAllowed = true;
            S.fenceVerifiedAt = Date.now();
            return;
          } catch {
            // Revision moved under us: read the record that won and
            // decide against it instead of overwriting it blindly.
          }
        }
        throw new Error(`The version fence could not be read or raised, so ${action} is paused. Your local edits are preserved.`);
      })().finally(() => { S.fenceCheckPromise = null; });
    }
    return S.fenceCheckPromise;
  }

  // Every existing upload gate goes through requireActive, so the
  // fence is enforced once, after activation, for all of them.
  const requireActive = ctx.requireActive;
  ctx.requireActive = async (action, options) => {
    await requireActive(action, options);
    await requireCurrentVersion(action);
  };

  Object.assign(ctx, { requireCurrentVersion });
}
