// PIXIE features/graph/graph-root: the anchor the whole picture hangs from.
// The root is not a page and is never stored: it exists for every graph, it is
// always called Home, and a top-level page is joined to it with a parent line.
// Behavioural reference: Ultima's graph, which always adds a root node
// (js/graph.js) and sends a parentless page to its top anchor rather than to
// another page (js/graph-model.js). Because nothing here comes from the data,
// renaming, deleting or reordering pages cannot move the anchor.
export const ROOT_ID = 'root';

export function rootNode(colorToken) {
  return {
    id: ROOT_ID, kind: 'root', title: 'Home', colorToken,
  };
}

export function isRoot(id) {
  return id === ROOT_ID;
}

// Where a page's parent line starts: its own live parent, or the root when it
// has none or when the parent it names is gone.
export function anchorOf(page, pageIds) {
  return page.parentId && pageIds.has(page.parentId) ? page.parentId : ROOT_ID;
}
