// PIXIE data/onedrive/write-small: Conditional PUT, create-only small PUT, and exact-byte lost-response reconcile.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.

import { RevMismatch } from '../provider-contract.mjs';

// ctx-contract: requires=cacheItem,graph,invalidateChildren,resolveItem,state,verifiedWrite install-requires=state provides=conditionalPut,createSmallPut,reconcileCreateOnly
export function installWriteSmall(ctx) {
  const S = ctx.state;
async function conditionalPut(itemId, expectedRev, bytes, reason) {
  return ctx.graph.request(`/me/drive/items/${encodeURIComponent(itemId)}/content`, {
    method: 'PUT', reason,
    headers: { 'If-Match': expectedRev, 'Content-Type': 'text/plain; charset=utf-8' },
    body: bytes,
  });
}

// Small creates are one PUT with conflictBehavior=fail: the
// create-only guard is identical to an upload session's, without
// the session POST plus direct-upload round trip. Ambiguous
// responses reconcile by exact bytes below; different existing
// bytes are never overwritten. Large files keep upload sessions.

async function reconcileCreateOnly(path, text, parentId, name, reason) {
  ctx.invalidateChildren(parentId);
  const { item } = await ctx.resolveItem(path, `${reason}-reconcile-index`);
  if (!item) return null;
  if (item.folder) throw new RevMismatch(path);
  S.stats.contentReads += 1;
  const content = await ctx.graph.request(
    `/me/drive/items/${encodeURIComponent(item.id)}/content`,
    { raw: true, reason: `${reason}-reconcile-content` },
  );
  if (content.text !== text) throw new RevMismatch(path);
  ctx.cacheItem(path, { id: item.id, parentId, rev: item.eTag });
  return { rev: item.eTag, id: item.id, verification: 'reconcile-identical' };
}

async function createSmallPut(path, text, bytes, parentId, name, reason) {
  let uploaded;
  try {
    uploaded = await ctx.graph.request(
      `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`,
      {
        method: 'PUT', reason,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: bytes,
      },
    );
  } catch (error) {
    // 409 is the create-only collision. A network/timeout/5xx
    // response may also have landed. Reconcile by exact bytes:
    // identical content is adopted (lost response / replay),
    // different content is a revision mismatch for the caller
    // to reallocate around, and absence rethrows the original
    // failure so the pending operation retries later. Existing
    // bytes are never overwritten.
    const ambiguous = error.status === 409 || error.status === 0
      || [408, 429, 500, 502, 503, 504].includes(error.status);
    if (!ambiguous) throw error;
    const adopted = await ctx.reconcileCreateOnly(path, text, parentId, name, reason);
    if (adopted) { S.stats.writes += 1; return adopted; }
    if (error.status === 409) throw new RevMismatch(path);
    throw error;
  }
  S.stats.writes += 1;
  ctx.invalidateChildren(parentId);
  return ctx.verifiedWrite(
    uploaded, bytes, text, path, parentId,
    `${reason}-readback-hash-absent`,
  );
}
  Object.assign(ctx, { conditionalPut, reconcileCreateOnly, createSmallPut });
}
