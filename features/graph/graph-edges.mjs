// PIXIE features/graph: the graph's nodes and edges as plain data.
// Pure over live pages and tags. A node is either a page or a tag;
// a tag node is drawn as "# Name", exactly as the approved mockup
// shows. Three edge kinds, each one meaning one thing:
// parent (a page under its parent), tag (a page joined to a tag it
// carries), reference (one page linking to another through its
// stored links). Deleted pages and tags never reach the graph.
import { pageTitle } from '../../core/page-title.mjs';
import { tagColorToken } from '../../core/tag-color.mjs';

const PROOF_PAGE_ID = 'proof-page';

export const EDGE_KINDS = Object.freeze(['parent', 'tag', 'reference']);

function livePages(pagesInput) {
  return (pagesInput ?? []).filter(
    (page) => page && !page.deleted && page.id !== PROOF_PAGE_ID);
}

function liveTags(tagsInput) {
  return (tagsInput ?? []).filter((tag) => tag && !tag.deleted && tag.id);
}

function pageNode(page, tagsById) {
  const assigned = (page.tags ?? [])
    .map((id) => tagsById.get(id))
    .filter(Boolean);
  const first = assigned[0] ?? null;
  return {
    id: page.id,
    kind: 'page',
    pageId: page.id,
    title: pageTitle(page),
    colorToken: tagColorToken(first?.color),
    tagIds: assigned.map((tag) => tag.id),
  };
}

function tagNode(tag) {
  return {
    id: `tag:${tag.id}`,
    kind: 'tag',
    tagId: tag.id,
    title: `# ${tag.name ?? ''}`.trim(),
    colorToken: tagColorToken(tag.color),
  };
}

// Edges are directed in meaning but drawn undirected. A pair is
// emitted once: the same two pages never produce two tag edges, and
// a link that points back at a page already joined is not doubled.
export function buildGraph(pagesInput, tagsInput = [], { kinds = EDGE_KINDS } = {}) {
  const wanted = new Set(EDGE_KINDS.filter((kind) => kinds.includes(kind)));
  const pages = livePages(pagesInput);
  const tags = liveTags(tagsInput);
  const tagsById = new Map(tags.map((tag) => [tag.id, tag]));
  const pageIds = new Set(pages.map((page) => page.id));
  const nodes = pages.map((page) => pageNode(page, tagsById));
  const edges = [];
  const seen = new Set();
  const add = (kind, from, to) => {
    if (from === to) return;
    const key = `${kind}|${[from, to].sort().join('|')}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ kind, from, to });
  };
  // The root is the first top-level page: Home. A page with no live parent is
  // joined to it with a parent line, the way Ultima joins a top-level page to
  // its top anchor (js/graph-model.js: `else if (!p && !orphan(id)) edges.push(
  // { a: page, b: topKey })`), so no page floats with no line to the picture.
  const topLevel = pages
    .filter((page) => !page.parentId || !pageIds.has(page.parentId))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const root = topLevel[0] ?? null;
  if (wanted.has('parent')) {
    for (const page of pages) {
      if (root && page.id === root.id) continue;
      if (page.parentId && pageIds.has(page.parentId)) add('parent', page.parentId, page.id);
      else if (root) add('parent', root.id, page.id);
    }
  }
  if (wanted.has('reference')) {
    for (const page of pages) {
      for (const link of page.links ?? []) {
        if (pageIds.has(link)) add('reference', page.id, link);
      }
    }
  }
  if (wanted.has('tag')) {
    const members = new Map();
    for (const page of pages) {
      for (const tagId of page.tags ?? []) {
        const tag = tagsById.get(tagId);
        if (!tag) continue;
        if (!members.has(tagId)) members.set(tagId, []);
        members.get(tagId).push(page.id);
      }
    }
    for (const tag of tags) {
      const pagesOfTag = members.get(tag.id);
      if (!pagesOfTag?.length) continue;
      nodes.push(tagNode(tag));
      for (const pageId of pagesOfTag) add('tag', pageId, `tag:${tag.id}`);
    }
  }
  return { nodes, edges };
}
