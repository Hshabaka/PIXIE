// PIXIE data/onedrive/remove: Conditional delete with optional absence verification.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.
import { SELECT, OneDriveError, pathKind } from './paths.mjs';
import { RevMismatch } from '../provider-contract.mjs';

// ctx-contract: requires=cachedItem,forgetItem,graph,invalidateChildren,resolveItem,state,withLayoutRecovery install-requires=state provides=remove,removeOnce
export function installRemove(ctx) {
  const S = ctx.state;
async function removeOnce(path, expectedRev, { verify = true, knownItemId = null } = {}) {
  const knownEntry = expectedRev
    ? (knownItemId
      ? { id: knownItemId, rev: expectedRev, parentId: null }
      : ctx.cachedItem(path))
    : null;
  const { item, parentId } = knownEntry?.rev === expectedRev
    ? { item: { id: knownEntry.id, eTag: knownEntry.rev }, parentId: knownEntry.parentId }
    : await ctx.resolveItem(path);
  if (!item || item.folder || item.eTag !== expectedRev) throw new RevMismatch(path);
  try {
    await ctx.graph.request(`/me/drive/items/${encodeURIComponent(item.id)}`, {
      method: 'DELETE', reason: `${pathKind(path)}-delete`,
      headers: { 'If-Match': expectedRev },
    });
  } catch (error) {
    if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
    throw error;
  }
  S.stats.removes += 1;
  ctx.forgetItem(path);
  ctx.invalidateChildren(parentId
    ?? S.folderIds.get(path.split('/').slice(0, -1).join('/')) ?? null);
  if (!verify) return { removed: true, verified: false };
  try {
    await ctx.graph.request(`/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`, { reason: `${pathKind(path)}-delete-verify` });
    throw new OneDriveError('delete-unverified', `${path} still exists after delete. Not reported as cleaned.`);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  return { removed: true, verified: true };
}
async function remove(path, expectedRev, options = {}) {
  return ctx.withLayoutRecovery(() => ctx.removeOnce(path, expectedRev, options));
}
  Object.assign(ctx, { removeOnce, remove });
}
