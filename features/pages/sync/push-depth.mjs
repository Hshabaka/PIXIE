// PIXIE features/pages/sync/push-depth: how deep a page sits in the local tree, so dirty pages upload parent first.
// Extracted from push-dirty.mjs. It takes the local page map and returns
// the depth lookup, caching every level it walks.
export function createDepthIndex(localById) {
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
