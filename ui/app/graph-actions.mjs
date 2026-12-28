// PIXIE ui/app/graph: Home graph wiring. A page node opens that page
// exactly as a row does; a tag node opens the Tags screen. The three
// filter buttons decide which edge kinds are drawn, and the add
// button puts a new page under the selected node, ready to name.
// Writes go through the same session path a row edit uses.
import { planChildPage } from '../../features/pages/child-page.mjs';
import { EDGE_KINDS } from '../../features/graph/graph-edges.mjs';
import { mountGlyph } from '../home/network-glyph.mjs';
import { isolateGraph } from '../graph/graph-view.mjs';

export function installGraphActions(ctx) {
  const { session, isSignedIn, el } = ctx;
  const S = ctx.state;

  function openGraphNode(node) {
    if (!node) return;
    if (node.kind === 'tag') {
      ctx.openTagsScreen();
      return;
    }
    clearTimeout(S.saveTimer);
    const edited = ctx.currentEditedPage();
    if (edited) session.setLocal(edited);
    S.activeView = 'home';
    S.focusedPageId = node.pageId;
    S.selectedId = node.pageId;
    S.graphSelectedId = node.pageId;
    S.outlineSelectedId = node.pageId;
    ctx.render();
  }

  function toggleGraphKind(kind) {
    if (!EDGE_KINDS.includes(kind)) return;
    const current = S.graphKinds ?? ['parent', 'tag'];
    S.graphKinds = current.includes(kind)
      ? current.filter((entry) => entry !== kind)
      : [...current, kind];
    ctx.render();
  }

  // ISOLATE keeps the selected node's chain, subtree and tags; showing the
  // whole picture again clears both the filter and the remembered state.
  function isolateSelected(seedId) {
    if (!seedId) return;
    S.graphIsolated = seedId;
    S.graphSelectedId = seedId;
    isolateGraph(seedId);
    ctx.render();
  }

  function showWholeGraph() {
    S.graphIsolated = null;
    isolateGraph(null);
    ctx.render();
  }

  // "All" is the plain reading of the filter row: every edge kind drawn.
  function showAllKinds() {
    S.graphKinds = [...EDGE_KINDS];
    S.graphIsolated = null;
    isolateGraph(null);
    ctx.render();
  }

  function addPageUnderSelected() {
    clearTimeout(S.saveTimer);
    const edited = ctx.currentEditedPage();
    if (edited) session.setLocal(edited);
    // One selection model: the row circle, a graph node and a page
    // opened from either all write the same id, so + always adds under
    // the node the ring and the selection circle are both showing.
    const parentId = S.outlineSelectedId ?? S.graphSelectedId ?? S.selectedId ?? null;
    const { page } = planChildPage(session.listLocal(), parentId,
      `page-${globalThis.crypto.randomUUID()}`);
    session.setLocal(page);
    S.selectedId = page.id;
    S.graphSelectedId = page.id;
    S.outlineSelectedId = page.id;
    S.focusedPageId = page.id;
    S.pageEditing = true;
    S.activeView = 'home';
    ctx.persist();
    ctx.scheduleAutoSync();
    ctx.render();
    if (isSignedIn()) void ctx.pushSelected(session.getLocal(page.id));
  }

  // The Home glyph is Ultima's animated network: mounted once, it keeps
  // moving while the bar is on screen and opens the full structure.
  const glyphButton = el['home-glyph'];
  if (glyphButton && !glyphButton.dataset.mounted) {
    glyphButton.dataset.mounted = '1';
    const top = session.listLocal().filter((page) => !page.deleted && !page.parentId).length;
    mountGlyph(glyphButton, {
      count: Math.max(1, Math.min(5, top || 1)),
      reducedMotion: () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    });
    glyphButton.addEventListener('click', () => {
      if (S.activeView === 'outliner') closeOutliner();
      else openOutliner();
    });
  }

  function openOutliner() {
    S.activeView = 'outliner';
    ctx.render();
  }

  function closeOutliner() {
    S.activeView = 'home';
    ctx.render();
  }

  const allButton = el['graph-all'];
  if (allButton) allButton.addEventListener('click', showAllKinds);
  for (const [id, kind] of [['graph-parent', 'parent'], ['graph-tag', 'tag'],
    ['graph-reference', 'reference']]) {
    el[id]?.addEventListener('click', () => toggleGraphKind(kind));
  }
  el['home-pages']?.addEventListener('click', openOutliner);
  el['close-outliner']?.addEventListener('click', closeOutliner);
  el['home-add']?.addEventListener('click', addPageUnderSelected);
  el['outliner-add']?.addEventListener('click', addPageUnderSelected);
  el['outliner-panel-add']?.addEventListener('click', addPageUnderSelected);
  el['home-tags']?.addEventListener('click', () => ctx.openTagsScreen());

  Object.assign(ctx, {
    isolateGraph: isolateSelected,
    showWholeGraph,
    openGraphNode, toggleGraphKind, addPageUnderSelected, openOutliner, closeOutliner,
  });
}
