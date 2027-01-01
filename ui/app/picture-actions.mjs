// PIXIE ui/app/picture: the picture is the page. This module mounts the
// preview's graph view into #picture and hands it the app's own session, so
// Home is drawn from the same pages and tags every other surface reads.
// Group a: the picture itself, with the pages and tags it draws. Writes arrive
// in the later groups (delete/move/reparent, then tag many/quick add, then
// step/back/filter).
import { mountGraphView } from '../graph/graph-view.mjs';
import { createPanels } from './panel.mjs';
import { createNote } from './note.mjs';
import { openTagSheet } from '../page/page-tags.mjs';
import { openWhenPanel } from '../page/page-when-panel.mjs';
import { closeDatepick, isOpen as whenPanelOpen } from '../page/datepick.mjs';
import { openTagEditor } from '../tags/tag-editor.mjs';
import {
  addCommentOn, addLineAfterOn, deleteCommentsOn, deleteLinesOn, indentCommentsOn,
  indentLinesOn, moveCommentOn, moveLinesOn, rewriteLineOn, setCommentOn, setLineTypeOn,
  setTitleOn, toggleLineOn, writeLineOn,
} from '../../features/pages/page-edit.mjs';

export function installPicture(ctx) {
  const { el, session } = ctx;
  const host = el['picture'];
  if (!host) return null;
  // Every write goes through the session, the same path a row edit uses, and
  // then the picture is redrawn from what the session now holds.
  const pages = () => session.listLocal();
  const tags = () => session.listTags();
  const redraw = () => {
    ctx.render();
    view?.render({ pages: pages(), tags: tags() });
  };
  const byId = (id) => pages().find((one) => one.id === id && !one.deleted);
  // A page id that no page in this session has taken yet.
  const newPageId = () => {
    let n = pages().length + 1;
    const taken = new Set(pages().map((one) => one.id));
    while (taken.has(`page-${n}`)) n += 1;
    return `page-${n}`;
  };

  function deleteOne(id, { cascade = false } = {}) {
    const page = byId(id);
    if (!page) return;
    session.deletePage(page, { cascade });
    redraw();
  }

  function reparentOne(plan) {
    const id = plan?.id ?? plan?.page?.id ?? plan?.pageId ?? null;
    const parentId = plan?.parentId ?? null;
    const page = id ? byId(id) : null;
    if (!page) return;
    session.setLocal({ ...page, parentId });
    redraw();
  }

  const steps = [];
  const view = mountGraphView(host, {
    getPages: pages,
    getTags: tags,
    isFixed: () => false,
    // group b: delete, move and reparent
    onDelete: (id, options) => deleteOne(id, options),
    onDeleteMany: (ids) => {
      for (const id of ids) {
        const page = byId(id);
        if (page) session.deletePage(page);
      }
      redraw();
    },
    onMove: (page) => {
      if (!page?.id) return;
      session.setLocal(page);
      redraw();
    },
    onMoveMany: (ids, parentId) => {
      for (const id of ids) {
        const page = byId(id);
        if (page) session.setLocal({ ...page, parentId: parentId ?? null });
      }
      redraw();
    },
    onReparent: (plan) => reparentOne(plan),
    onReparentMany: ({ ids = [], parentId = null } = {}) => {
      for (const id of ids) {
        const page = byId(id);
        if (page) session.setLocal({ ...page, parentId });
      }
      redraw();
    },
    onReparentRefused: () => {},
    // The page a dropped dot opens.
    onEdit: (id) => { ctx.panels?.openPage?.(id); },
    onEditTag: (id) => { ctx.openTagEditor(id); },
    onFilterTag: (id) => { ctx.state.pictureFilter = { only: id }; ctx.render(); },
    onDeleteTag: () => {},
    onRestoreTag: () => {},
    // group c: a quick note from Home, a new page from the corner, and a tag
    // put on a whole selection. Tag definitions themselves belong to the tag
    // card and arrive with it.
    onQuickAdd: (text) => {
      const title = String(text ?? '').trim();
      if (!title) return false;
      session.createLocalPage({
        id: newPageId(),
        title,
        parentId: null,
        order: pages().length,
      });
      redraw();
      return true;
    },
    onAdd: ({ parentId = null, kind = 'page' } = {}) => {
      if (kind !== 'page') return;
      session.createLocalPage({
        id: newPageId(),
        title: '',
        parentId: parentId ?? null,
        order: pages().length,
      });
      redraw();
    },
    // group d: the filter the picture is showing, and the steps Back walks.
    getFilter: () => ctx.state.pictureFilter ?? {},
    onFilterChange: (next) => { ctx.state.pictureFilter = next ?? {}; },
    onFilterTag: (id) => { ctx.state.pictureFilter = { only: id }; ctx.render(); },
    onFilterReminder: () => { ctx.state.pictureFilter = { time: 'has' }; },
    onClearOnly: () => { ctx.state.pictureFilter = {}; },
    onStep: () => {
      steps.push({ root: view?.root ?? null, filter: { ...(ctx.state.pictureFilter ?? {}) } });
      if (steps.length > 50) steps.shift();
    },
    onBack: () => {
      if (ctx.panels?.oweBack?.()) { ctx.panels.stepBack(); return true; }
      const previous = steps.pop();
      if (!previous) return false;
      ctx.state.pictureFilter = previous.filter ?? {};
      view?.setRoot(previous.root ?? null);
      return true;
    },
    onTagMany: (ids, tagId) => {
      const set = new Set(ids);
      const chosen = pages().filter((one) => set.has(one.id));
      const carries = (page) => (page.tags ?? []).includes(tagId);
      const onEvery = chosen.length > 0 && chosen.every(carries);
      for (const page of chosen) {
        const next = new Set(page.tags ?? []);
        if (onEvery) next.delete(tagId); else next.add(tagId);
        session.setLocal({ ...page, tags: [...next] });
      }
      redraw();
    },
  });
  ctx.picture = view;
  // The page a dropped dot opens stands over the picture: the panels keep that
  // screen and the sheets above it, and they need the picture's own stage.
  ctx.view = view;
  // The When panel stands over the page: the picture's own steps ask whether it is
  // up before they take a step, and put it away before the page under it moves.
  ctx.closeWhen = () => closeDatepick();
  ctx.whenOpen = () => whenPanelOpen();
  ctx.panels = createPanels(ctx);
  // The panels the page screen asks for: its own tags, its day and time, and the
  // tag card a tag dot opens. Each one writes through the session.
  ctx.note = createNote(view.elements.stage);
  ctx.openTagSheet = (id) => openTagSheet(ctx, id);
  ctx.openWhenPanel = (id, anchor) => openWhenPanel(ctx, id, anchor);
  ctx.openTagEditor = (id, options) => openTagEditor(ctx, id, options);
  ctx.openSheet = (options) => ctx.panels.openSheet(options);
  // Every write the page screen makes: one page in, one page out, through the
  // session so sync, merge and the version fence see it.
  const change = (id, fn) => {
    const page = byId(id) ?? session.getLocal?.(id);
    if (!page) return;
    const next = fn(page);
    if (next) session.setLocal(next);
    redraw();
  };
  // What the sheets the page opens need from the app: the page's tags are written
  // through the session like every other edit, and the picture and the page are
  // drawn again from what the session now holds.
  ctx.setPageTags = (id, tags) => change(id, (page) => ({ ...page, tags }));
  ctx.draw = () => redraw();
  ctx.refreshPage = (id) => ctx.panels?.refreshPage?.(id);
  ctx.writeLine = (id, text) => change(id, (page) => writeLineOn(page, text));
  ctx.setLine = (id, index, value) => change(id, (page) => (
    rewriteLineOn(page, index, (line) => ({ line: value, stamp: line }))));
  ctx.addLineAfter = (id, index, type) => change(id, (page) => addLineAfterOn(page, index, type));
  ctx.setLineType = (id, index, type) => change(id, (page) => setLineTypeOn(page, index, type));
  ctx.toggleLine = (id, index) => change(id, (page) => toggleLineOn(page, index));
  ctx.deleteLines = (id, indexes) => change(id, (page) => deleteLinesOn(page, indexes));
  ctx.moveLines = (id, indexes, delta) => change(id, (page) => moveLinesOn(page, indexes, delta).page);
  ctx.indentLines = (id, indexes, delta) => change(id, (page) => indentLinesOn(page, indexes, delta));
  ctx.addComment = (id, index) => change(id, (page) => addCommentOn(page, index));
  ctx.setComment = (id, index, commentId, text) => change(id, (page) => (
    setCommentOn(page, index, commentId, text)));
  ctx.deleteComments = (id, pairs) => change(id, (page) => deleteCommentsOn(page, pairs));
  ctx.indentComments = (id, pairs, delta) => change(id, (page) => indentCommentsOn(page, pairs, delta));
  ctx.moveComment = (id, index, commentId, delta) => change(id, (page) => (
    moveCommentOn(page, index, commentId, delta)));
  ctx.setTitle = (id, title) => change(id, (page) => setTitleOn(page, title));
  ctx.setTaskDone = (id, done) => change(id, (page) => ({ ...page, taskDone: done === true }));
  ctx.addChild = (id) => {
    session.createLocalPage({ id: newPageId(), title: '', parentId: id, order: pages().length });
    redraw();
  };
  ctx.deletePages = (ids) => {
    for (const id of ids) {
      const page = byId(id);
      if (page) session.deletePage(page);
    }
    redraw();
  };
  return view;
}
