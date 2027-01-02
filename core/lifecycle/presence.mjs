// PIXIE core/lifecycle/presence: Presence-card listing, cached reads, and conditional upsert.
// Installed by lifecycle.mjs on the shared ctx and S (the one
// mutable lifecycle state object). Cross-module calls go through
// ctx; cleanup guards are unchanged by this division.
import { presencePath, serializePresence, parsePresence, isRevMismatch } from './records.mjs';
import { assertRecordFilename } from '../schema-registry.mjs';

// ctx-contract: requires=listEntries,mapBounded,now,presenceHeartbeatMs,readListed,state,store install-requires=state provides=listPresenceEntries,readPresence,readPresenceCards,upsertPresence
export function installPresence(ctx) {
  const S = ctx.state;
async function listPresenceEntries() {
  return (await ctx.listEntries('devices/'))
    .filter((entry) => /^devices\/device-[A-Za-z0-9-]+\.json$/.test(entry.path));
}

async function readPresenceCards(prefetchedEntries = null) {
  const entries = prefetchedEntries ?? await ctx.listPresenceEntries();
  const cards = (await ctx.mapBounded(entries, async ({ path, rev, id }) => {
    const deviceId = path.slice('devices/'.length, -'.json'.length);
    const cached = S.presenceCache.get(deviceId)?.path === path
      ? S.presenceCache.get(deviceId) : null;
    if (cached && rev && cached.rev === rev) {
      return id && cached.id !== id ? { ...cached, id } : cached;
    }
    const entry = await ctx.readListed(path, 'presence-card', rev);
    if (!entry) return null;
    const card = { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev, id: entry.id ?? id ?? null };
    S.presenceCache.set(card.deviceId, card);
    return card;
  })).filter(Boolean);
  const liveIds = new Set(cards.map((card) => card.deviceId));
  for (const deviceId of S.presenceCache.keys()) {
    if (!liveIds.has(deviceId)) S.presenceCache.delete(deviceId);
  }
  return cards.sort((a, b) => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId));
}

async function readPresence(deviceId, { fresh = false, forceContent = false } = {}) {
  if (!fresh && S.presenceCache.has(deviceId)) return S.presenceCache.get(deviceId);
  // Fresh deactivation check before upload: one scoped stat of the
  // known card. If its revision is unchanged, the cached card is
  // still exact and no content read is paid for.
  if (fresh && !forceContent && S.presenceCache.has(deviceId) && ctx.store.stat) {
    const cached = S.presenceCache.get(deviceId);
    const stat = await ctx.store.stat(presencePath(deviceId));
    if (stat && stat.rev === cached.rev) {
      const card = stat.id && cached.id !== stat.id ? { ...cached, id: stat.id } : cached;
      S.presenceCache.set(deviceId, card);
      return card;
    }
    if (!stat) S.presenceCache.delete(deviceId);
  }
  const path = presencePath(deviceId);
  // A changed card revision (for example a stale persisted card
  // from the old deferred heartbeat, or a real deactivation)
  // needs the card content to decide active state, but not a
  // second metadata request: the fresh stat already supplied
  // the revision, and the devices listing is cached from it.
  const entry = (fresh || forceContent) && S.presenceCache.has(deviceId) && ctx.store.readContent
    ? await ctx.store.readContent(path, { reason: 'presence-refresh' })
    : await ctx.store.read(path);
  const card = entry ? { ...assertRecordFilename('presence', path, parsePresence(entry.text)), path, rev: entry.rev, id: entry.id ?? S.presenceCache.get(deviceId)?.id ?? null } : null;
  if (card) S.presenceCache.set(deviceId, card); else S.presenceCache.delete(deviceId);
  return card;
}

// Presence updates are monotonic in appliedOp. A normal sync never
// reactivates a deactivated card; rejoining is an explicit action.
async function upsertPresence({ deviceId, name, appliedOp = 0, lastSyncAt = null, reactivate = false, fresh = false, knownExisting = undefined }) {
  const path = presencePath(deviceId);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = attempt === 0 && knownExisting !== undefined
      ? knownExisting
      : await ctx.readPresence(deviceId, { fresh: fresh || attempt > 0, forceContent: attempt > 0 });
    const at = ctx.now();
    const requestedName = name && name !== 'Unnamed device' ? name : '';
    // A card that only ever had its own id as a name is unnamed; keep it
    // nameless so the UI can say "Unnamed device" instead of an id.
    const keptName = existing?.name && existing.name !== deviceId ? existing.name : '';
    const card = {
      deviceId,
      name: requestedName || keptName,
      active: reactivate ? true : existing?.active !== false,
      appliedOp: Math.max(existing?.appliedOp ?? 0, appliedOp ?? 0),
      lastSyncAt: lastSyncAt ?? existing?.lastSyncAt ?? null,
      updatedAt: at,
      deactivatedAt: reactivate ? null : existing?.deactivatedAt ?? null,
    };
    // A heartbeat timestamp alone does not justify a cloud write
    // on every Pull. Identity, active state, applied operation,
    // or an explicit reactivation still write immediately.
    const lastSyncAge = existing?.lastSyncAt
      ? Date.parse(at) - Date.parse(existing.lastSyncAt)
      : Infinity;
    if (existing && !reactivate
        && card.name === existing.name
        && card.active === existing.active
        && card.appliedOp === existing.appliedOp
        && (!lastSyncAt || (lastSyncAge >= 0 && lastSyncAge < ctx.presenceHeartbeatMs))) {
      return existing;
    }
    try {
      const written = await ctx.store.write(path, serializePresence(card), existing?.rev ?? null, {
        reason: 'presence-write-put', knownItemId: existing?.id ?? null,
      });
      const saved = { ...card, path, rev: written.rev, id: written.id ?? existing?.id ?? null };
      S.presenceCache.set(deviceId, saved);
      return saved;
    } catch (error) {
      if (!isRevMismatch(error) || attempt === 4) throw error;
    }
  }
  throw new Error('presence update kept conflicting');
}
  Object.assign(ctx, { listPresenceEntries, readPresenceCards, readPresence, upsertPresence });
}
