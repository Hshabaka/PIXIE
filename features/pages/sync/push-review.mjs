// PIXIE features/pages/sync/push-review: which remote revision a Push reviews
// before its conditional PUT. The just-completed Pull index is reused when its
// revision still equals the exact base (or the page is brand-new and absent),
// a held entry Pull already fetched is reused as is, and a changed revision
// pays one scoped pages-index read. The conditional PUT is the guard in every
// case: a writer landing after the index turns into fresh review, merge or
// conflict.
import { pagePath, serializePage } from '../../../core/page.mjs';

// The cached decision, no request: what the Pull already proved.
export function planReview(ctx, S, page, { basePage, baseRev, baseItemId }) {
  if (S.pullIndex && basePage && S.pullIndex.get(page.id) === baseRev) {
    return { entry: { text: serializePage(basePage), rev: baseRev, id: baseItemId }, reason: 'pull-index-reused' };
  }
  if (S.pullIndexComplete && !basePage && !ctx.engine.isAbsent(page.id)
      && !S.pullIndex.has(page.id)) {
    return { entry: null, reason: 'pull-index-absent-new-page' };
  }
  if (S.pullHeldEntries.has(page.id)
      && S.pullHeldEntries.get(page.id).rev === S.pullIndex?.get(page.id)) {
    const held = S.pullHeldEntries.get(page.id);
    return {
      entry: { text: serializePage(held.page), rev: held.rev, id: held.id ?? baseItemId },
      reason: 'pull-held-entry-reused',
    };
  }
  if (S.pullIndexComplete && basePage && !S.pullIndex.has(page.id)) {
    // Complete index proved permanent absence: the engine turns a live local
    // edit into the explicit remote-deleted conflict and an accepted deletion
    // into already-deleted. No PUT.
    return { entry: null, reason: 'pull-index-absent' };
  }
  if (basePage && baseRev && baseItemId && !S.pullIndexComplete) {
    // Never when a complete index already proved this page absent/changed:
    // that is the returning-after-cleanup case, where an optimistic PUT could
    // resurrect a permanently removed page.
    return { entry: { text: serializePage(basePage), rev: baseRev, id: baseItemId }, reason: 'known-base-reused' };
  }
  return { entry: undefined, reason: 'pages-index-review' };
}

// One scoped pages-index read that both proves the base revision and seeds
// every child's id and revision, so reparenting is one conditional PUT per
// child with no re-review.
async function reviewFromIndex(ctx, S, page, { basePage, baseRev, baseItemId }) {
  if (!ctx.store.listEntries) {
    return {
      entry: ctx.store.readContent
        ? await ctx.store.readContent(pagePath(page.id), { reason: 'page-review' })
        : await ctx.store.read(pagePath(page.id), { reason: 'page-review' }),
      reason: 'fresh-review-read',
    };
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
  if (!entry) return { entry: null, reason: 'pages-index-absent' };
  if (basePage && entry.rev && entry.rev === baseRev) {
    return { entry: { text: serializePage(basePage), rev: baseRev, id: entry.id ?? baseItemId }, reason: 'pages-index-reused' };
  }
  // Cloud moved since base (or an unknown page already exists): merge and
  // conflict need the exact remote text. The listing just cached this item
  // id/revision, so this is content-only.
  return {
    entry: ctx.store.readContent
      ? await ctx.store.readContent(pagePath(page.id), { reason: 'page-review', knownRev: entry.rev ?? null })
      : await ctx.store.read(pagePath(page.id), { reason: 'page-review' }),
    reason: 'pages-index-changed-content',
  };
}

export async function readReview(ctx, S, page, base) {
  const plan = planReview(ctx, S, page, base);
  return plan.reason === 'pages-index-review'
    ? reviewFromIndex(ctx, S, page, base) : plan;
}
