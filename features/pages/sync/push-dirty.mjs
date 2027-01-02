// PIXIE features/pages/sync/push-dirty: every dirty page, in parent-first order, with bounded parallelism and a held child when its parent did not sync.
// Extracted from push.mjs. ctx and S are passed in, so the ordering rules
// and the worker pool read the live state instead of a captured closure.
import { PROOF_PAGE_ID } from '../page-library.mjs';

// ctx-contract: requires=engine,pushPage install-requires=- provides=-
export function createPushDirty(ctx, S) {
  return async function pushDirty() {
  const localById = new Map(ctx.engine.listLocal().map((page) => [page.id, page]));
  const depth = createDepthIndex(localById);
  const dirty = ctx.engine.dirtyPages(PROOF_PAGE_ID)
    .sort((a, b) => depth(a) - depth(b) || a.order - b.order || a.id.localeCompare(b.id));
  const pending = new Map();
  for (const page of dirty) {
    // Created and deleted before ever syncing: nothing exists in
    // the cloud to delete, so no marker or operation is uploaded.
    if (page.deleted && !ctx.engine.basePage(page.id) && !ctx.engine.isAbsent(page.id)) {
      ctx.engine.markAbsent(page);
      S.heldIds.delete(page.id);
    } else pending.set(page.id, page);
  }
  const resultsById = new Map();
  const errors = [];
  const succeeded = (result) => ['synced', 'merged', 'already-deleted'].includes(result?.status);
  // Independent dirty pages upload with bounded parallelism.
  // A dirty parent always completes before its child starts; if
  // the parent conflicts/fails, the child is held locally rather
  // than uploaded pointing at a parent the cloud does not have.
  // Result order remains the deterministic parent-first order.
  while (pending.size) {
    let progressed = false;
    for (const page of [...pending.values()]) {
      if (!page.parentId || !resultsById.has(page.parentId)) continue;
      if (!succeeded(resultsById.get(page.parentId))) {
        resultsById.set(page.id, {
          status: 'held', reason: 'parent-not-synced', page,
          conflicts: [{ line: -1, reason: 'parent-not-synced', parentId: page.parentId }],
        });
        S.heldIds.add(page.id);
        pending.delete(page.id);
        progressed = true;
      }
    }
    const ready = [...pending.values()]
      .filter((page) => !page.parentId || !pending.has(page.parentId));
    if (!ready.length) {
      if (progressed) continue;
      // Parent cycle: let the relation guard judge one page
      // explicitly instead of spinning or uploading the cycle.
      ready.push(pending.values().next().value);
    }
    let cursor = 0;
    async function worker() {
      while (cursor < ready.length) {
        const captured = ready[cursor++];
        const page = ctx.engine.getLocal(captured.id) ?? captured;
        pending.delete(page.id);
        try {
          const result = await ctx.pushPage(page);
          resultsById.set(page.id, result);
          for (const related of result.relatedResults ?? []) {
            if (pending.has(related.page.id)) {
              pending.delete(related.page.id);
              resultsById.set(related.page.id, related);
            }
          }
        } catch (error) {
          errors.push(error);
          resultsById.set(page.id, { status: 'failed', page, error });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, ready.length) }, worker));
  }
  const results = dirty
    .filter((page) => resultsById.has(page.id))
    .map((page) => resultsById.get(page.id));
  if (errors.length) {
    errors[0].pushResults = results;
    throw errors[0];
  }
  return results;
}
}

function createDepthIndex(localById) {
  const depthCache = new Map();
  return function depth(page) {
    if (depthCache.has(page.id)) return depthCache.get(page.id);
    const chain = [];
    const seen = new Set();
    let current = page;
    while (current?.parentId && localById.has(current.parentId)
      && !seen.has(current.id) && !depthCache.has(current.id)) {
      seen.add(current.id);
      chain.push(current);
      current = localById.get(current.parentId);
    }
    let value = current && depthCache.has(current.id)
      ? depthCache.get(current.id) : 0;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      value += 1;
      depthCache.set(chain[i].id, value);
    }
    if (!chain.length) depthCache.set(page.id, 0);
    return depthCache.get(page.id);
  };
}
