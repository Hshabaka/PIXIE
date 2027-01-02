// PIXIE features/pages/sync/push-review: which remote revision a Push reviews
// before its conditional PUT. The Pull index is reused when it still proves
// the exact base, a held entry Pull already fetched is reused as is, and
// anything else pays one scoped pages-index read. The conditional PUT is the
// guard in every case: a writer landing after the index turns into a fresh
// review, a merge or a conflict.
import { pagePath, serializePage } from '../../../core/page.mjs';

// The decision that costs no request: what this session already proved.
// ctx-contract: requires=engine,store install-requires=- provides=-
export function planReview(ctx, S, page, { basePage, baseRev, baseItemId }) {
  if (S.pullIndex && basePage && S.pullIndex.get(page.id) === baseRev) {
    return { entry: { text: serializePage(basePage), rev: baseRev, id: baseItemId }, reason: 'pull-index-reused' };
  }
  if (S.pullIndexComplete && !basePage && !ctx.engine.isAbsent(page.id) && !S.pullIndex.has(page.id)) {
    return { entry: null, reason: 'pull-index-absent-new-page' };
  }
  if (S.pullHeldEntries.has(page.id)
      && S.pullHeldEntries.get(page.id).rev === S.pullIndex?.get(page.id)) {
    const held = S.pullHeldEntries.get(page.id);
    return { entry: { text: serializePage(held.page), rev: held.rev, id: held.id ?? baseItemId }, reason: 'pull-held-entry-reused' };
  }
  if (S.pullIndexComplete && basePage && !S.pullIndex.has(page.id)) {
    // Complete index proved permanent absence; the engine turns a live local
    // edit into the explicit remote-deleted conflict and an accepted deletion
    // into already-deleted. No PUT.
    return { entry: null, reason: 'pull-index-absent' };
  }
  if (basePage && baseRev && baseItemId && !S.pullIndexComplete) {
    // Never when a complete index already proved this page absent or changed:
    // that is the returning-after-cleanup case, where an optimistic PUT could
    // resurrect a permanently removed page.
    return { entry: { text: serializePage(basePage), rev: baseRev, id: baseItemId }, reason: 'known-base-reused' };
  }
  return { entry: null, reason: 'pages-index-review' };
}

// The one request this Push owes when the session cannot prove the revision.
export async function runIndexReview(ctx, S, page, { basePage, baseRev, baseItemId, setReason }) {
  if (!ctx.store.listEntries) {
    setReason('fresh-review-read');
    return ctx.store.readContent
      ? ctx.store.readContent(pagePath(page.id), { reason: 'page-review' })
      : ctx.store.read(pagePath(page.id), { reason: 'page-review' });
  }
  const entries = await ctx.store.listEntries('pages/');
  S.pullIndexComplete = true;
  S.pullIndex = new Map();
  S.pullItemIds = new Map();
  for (const entry of entries) {
    const id = entry.path.slice('pages/'.length).replace(/\.json$/, '');
    S.pullIndex.set(id, entry.rev ?? null);
    S.pullItemIds.set(id, entry.id ?? null);
  }
  const entry = entries.find((item) => item.path === pagePath(page.id)) ?? null;
  if (!entry) {
    setReason('pages-index-absent');
    return null;
  }
  if (basePage && entry.rev && entry.rev === baseRev) {
    setReason('pages-index-reused');
    return { text: serializePage(basePage), rev: baseRev, id: entry.id ?? baseItemId };
  }
  setReason('pages-index-changed-content');
  return ctx.store.readContent
    ? ctx.store.readContent(pagePath(page.id), { reason: 'page-review', knownRev: entry.rev ?? null })
    : ctx.store.read(pagePath(page.id), { reason: 'page-review' });
}
