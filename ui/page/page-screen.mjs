// PIXIE ui/pages/page-screen: the page a dropped dot opens. The page itself, full
// frame - its name with when it is beside it, the tags it carries, what is written
// on it, what hangs under it - with the bar of its actions at the foot, Back in the
// top corner and the Home mark at the bar's right end.
//
// This file puts the parts in order and answers them; each part has its own home:
// the head is page-head.mjs, the tags page-tag-line.mjs, the text page-written.mjs
// with a line's mark, its editor and the list of types beside it, what hangs under
// it page-inside.mjs, the bar at the foot page-composer.mjs (its field, its
// actions and the count), the menu the slash opens page-insert.mjs and the Home
// mark page-home.mjs.
// Nothing here writes a page: the actions that do are asked of the picture, which
// is where every edit of a page already lives.
import { COPY } from '../copy.mjs';
import { lineText, lineType } from '../../features/pages/page-lines.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';
import { createPageHead } from './page-head.mjs';
import { createPageInside } from './page-inside.mjs';
import { createWritten } from './page-written.mjs';
import { createComposer } from './page-composer.mjs';
import { createLineBar } from './page-line-bar.mjs';
import { createInsertMenu } from './page-insert.mjs';
import { createPageHome } from './page-home.mjs';
import { createTypeMenu } from './page-type-menu.mjs';
import { beginLineEdit } from './page-line-edit.mjs';
import { beginCommentEdit } from './page-comment-edit.mjs';
import { createIcon } from '../icons.mjs';
import { beginTitleEdit } from './page-title-edit.mjs';

export function createPageScreen(ctx, id, {
  onOpen, onRefresh, onHome,
}) {
  const page = ctx.state.pages.find((one) => one.id === id && !one.deleted);
  if (!page) return null;
  const title = pageTitle(page);
  const lines = page.lines ?? [];
  const screen = document.createElement('section');
  screen.className = 'page-screen';
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-label', COPY.shell.page.label(title));

  // What is picked on this page, kept where a rebuild of the screen can still
  // read it: 'line:<index>' for a line of the writing, 'page:<id>' for a row of
  // the tree. The rail acts on these instead of on the page.
  const selection = ctx.pageSelection ?? (ctx.pageSelection = new Set());
  const pickedLines = () => new Set([...selection]
    .filter((key) => key.startsWith('line:'))
    .map((key) => Number(key.slice(5)))
    // A line that is no longer there cannot stay picked: a key left over from a
    // shorter page would point at whichever line took its place.
    .filter((index) => Number.isInteger(index) && index >= 0 && index < lines.length));
  const pickedPages = () => new Set([...selection]
    .filter((key) => key.startsWith('page:'))
    .map((key) => key.slice(5)));
  // A comment is picked by 'comment:<line>:<id>' - it belongs to its line, so both
  // numbers travel with it.
  const pickedComments = () => new Set([...selection]
    .filter((key) => key.startsWith('comment:'))
    .map((key) => key.slice(8)));
  const folded = ctx.pageFolded ?? (ctx.pageFolded = new Set());
  const syncBar = () => {
    composer.setSelection({
      lines: pickedLines().size,
      pages: pickedPages().size,
      comments: pickedComments().size,
    });
    placeBar();
  };

  // When the page is: the panel stands over the page itself, opened from the
  // bar's clock, and it writes as he answers.
  const askWhen = (anchor) => ctx.openWhenPanel(id, anchor);

  // The list of types one line's mark opens. It is one list for the page, moved
  // to whichever mark asked for it.
  let markIndex = null;
  const types = createTypeMenu({
    onPick: (type) => {
      if (markIndex === null) return;
      ctx.setLineType(id, markIndex, type);
    },
    // The one answer in the list that is not a type: a comment opens under the line,
    // ready to be written.
    onComment: () => {
      if (markIndex === null) return;
      ctx.addComment(id, markIndex);
      onRefresh({ keepSelection: true });
    },
  });

  const body = document.createElement('div');
  body.className = 'page-screen-body';
  const rule = document.createElement('div');
  rule.className = 'page-screen-rule';
  // The arrow stands in the middle of the divider between the writing and the pages
  // under it: it folds that whole lower half away so the writing has the screen (his
  // note of 1 Jan). Open until he says otherwise, and it stays as he left it while
  // he works on the page.
  const shut = ctx.pageInsideShut ?? (ctx.pageInsideShut = new Set());
  const lower = document.createElement('div');
  lower.className = 'page-lower';
  const ruleToggle = document.createElement('button');
  ruleToggle.type = 'button';
  ruleToggle.className = 'page-rule-toggle';
  ruleToggle.append(createIcon('chevron'));
  ruleToggle.addEventListener('click', () => {
    if (shut.has(id)) shut.delete(id); else shut.add(id);
    paintLower();
  });
  lower.append(ruleToggle);

  // A line kept, and Enter carrying on: the line under this one opens with the same
  // mark - a task makes a task, a bullet a bullet, a number the next number (his
  // note of 31 Dec, fifth round).
  function editLineAt(index) {
    const pageNow = ctx.state.pages.find((one) => one.id === id && !one.deleted);
    const row = document.querySelector(`.page-screen .page-line[data-index="${index}"]`);
    if (!pageNow || !row) return;
    beginLineEdit({
      row: row.closest('.page-line-wrap') ?? row,
      text: lineText((pageNow.lines ?? [])[index] ?? ''),
      onCommit: (value, options) => commitLine(index, value, options),
      onCancel: () => onRefresh({ keepSelection: true }),
    });
  }

  // A comment edited where it stands: a tap on its words puts the caret in them,
  // and one left empty is taken away (his note of 1 Jan).
  function commitComment(index, commentId, value) {
    const text = String(value ?? '').trim();
    if (!text) {
      ctx.deleteComments(id, [[index, commentId]]);
      selection.delete(`comment:${index}:${commentId}`);
      onRefresh({ keepSelection: true });
      return;
    }
    ctx.setComment(id, index, commentId, text);
    onRefresh({ keepSelection: true });
  }

  function editCommentAt(index, commentId) {
    const pageNow = ctx.state.pages.find((one) => one.id === id && !one.deleted);
    const comment = ((pageNow?.lineComments ?? [])[index] ?? []).find((one) => one.id === commentId);
    const box = document.querySelector(`.page-screen .page-comment[data-comment-id="${commentId}"]`);
    if (!comment || !box) return;
    beginCommentEdit({
      box,
      text: comment.text,
      onCommit: (value) => commitComment(index, commentId, value),
      onCancel: () => onRefresh({ keepSelection: true }),
    });
  }

  function commitLine(index, value, options = {}) {
    const pageNow = ctx.state.pages.find((one) => one.id === id && !one.deleted);
    const type = lineType((pageNow?.lines ?? [])[index] ?? '');
    ctx.setLine(id, index, value);
    if (options.next) ctx.addLineAfter(id, index, type);
    onRefresh({ keepSelection: true });
    if (options.next) requestAnimationFrame(() => editLineAt(index + 1));
  }

  // The small bar the one marked line wears under it (his note of 1 Jan, fourth
  // round). It is built once for the page and moved to whichever row is in hand the
  // moment a pick changes, so a move or an indent leaves it under the same line.
  const lineBar = createLineBar({ onAction: (name) => actOnSelection(name) });

  const written = createWritten(page, {
    onTick: (index) => ctx.toggleLine(id, index),
    onMark: (mark, index) => {
      markIndex = index;
      types.open(mark, lineType(lines[index]));
    },
    // A tap on the words edits them where they stand, with the stamp above them
    // saying when the line was added or last changed.
    onEdit: (index, row) => beginLineEdit({
      row,
      text: lineText(lines[index]),
      onCommit: (value, options) => commitLine(index, value, options),
      onCancel: () => onRefresh({ keepSelection: true }),
    }),
    onSelect: (index, next) => {
      if (next) selection.add(`line:${index}`); else selection.delete(`line:${index}`);
      syncBar();
    },
    onFold: (index) => {
      if (folded.has(index)) folded.delete(index); else folded.add(index);
      onRefresh({ keepSelection: true });
    },
    onCommentPick: (index, commentId, next) => {
      const key = `comment:${index}:${commentId}`;
      if (next) selection.add(key); else selection.delete(key);
      syncBar();
    },
    onCommentWrite: (index, commentId, value) => {
      ctx.setComment(id, index, commentId, value);
      onRefresh({ keepSelection: true });
    },
    onCommentEdit: (index, commentId) => editCommentAt(index, commentId),
    selected: pickedLines(),
    pickedComments: pickedComments(),
    folded,
  });

  // Where the small bar stands: under the one line in hand, or under the one comment
  // in hand, and nowhere else. A row of the tree has no bar of its own, and a line
  // picked beside one is not alone in hand, so the bar is the line's only while the
  // line is everything that is picked (his note of 1 Jan, fourth round).
  function placeBar() {
    const linesPicked = pickedLines();
    const commentsPicked = pickedComments();
    lineBar.remove();
    if (pickedPages().size) return;
    if (linesPicked.size === 1 && commentsPicked.size === 0) {
      const index = [...linesPicked][0];
      const wrap = written.querySelector(`.page-line[data-index="${index}"]`)?.closest('.page-line-wrap');
      if (!wrap) return;
      lineBar.setKind('line');
      wrap.append(lineBar);
      return;
    }
    if (commentsPicked.size === 1 && linesPicked.size === 0) {
      const key = [...commentsPicked][0];
      const at = key.indexOf(':');
      const wrap = written.querySelector(`.page-line[data-index="${key.slice(0, at)}"]`)?.closest('.page-line-wrap');
      const one = wrap?.querySelector(`.page-comment[data-comment-id="${key.slice(at + 1)}"]`);
      if (!one) return;
      lineBar.setKind('comment');
      one.after(lineBar);
    }
  }

  const writtenWrap = document.createElement('div');
  writtenWrap.className = 'page-written-wrap';
  writtenWrap.append(written);

  const inside = createPageInside(ctx.state, page, {
    onOpen,
    // A row's own box finishes that page, exactly as the page's header box does.
    onTaskDone: (pageId, next) => ctx.setTaskDone(pageId, next),
    selected: pickedPages(),
    onSelect: (pageId, next) => {
      if (next) selection.add(`page:${pageId}`); else selection.delete(`page:${pageId}`);
      syncBar();
    },
  });

  const head = createPageHead(ctx.state, page, {
    // The name is edited where it stands: there is no Edit button any more.
    onEditTitle: (headElement) => beginTitleEdit(headElement, page.title ?? '', {
      onCommit: (value) => ctx.setTitle(id, value),
      onCancel: () => onRefresh({ keepSelection: true }),
    }),
    // The page's own box: the one edit the head makes without a sheet.
    onToggleTask: (next) => ctx.setTaskDone(id, next),
  });
  lower.append(inside);
  body.append(head, rule, writtenWrap, lower);

  // The divider and its arrow follow what is under the page: a page with nothing
  // hanging under it has no lower half, so it carries neither a divider nor an arrow.
  function paintLower() {
    const has = inside.childElementCount > 0;
    const folded = has && shut.has(id);
    inside.hidden = !has || folded;
    lower.hidden = !has;
    // Folded, the lower half is the divider and nothing else, so the writing keeps
    // the room it gave back.
    lower.classList.toggle('is-shut', folded);
    ruleToggle.classList.toggle('is-shut', folded);
    ruleToggle.setAttribute('aria-expanded', folded ? 'false' : 'true');
    ruleToggle.setAttribute('aria-label', folded
      ? COPY.shell.page.tree.openSection : COPY.shell.page.tree.shutSection);
  }
  paintLower();

  // What a press does to what is picked, wherever it was pressed: the small bar
  // under a line asks for these, and so do the two marks and the two deletes on the
  // bar at the foot. Delete removes every picked item; When and Tag are about a
  // page, so they act on the picked rows (a line has nowhere to keep a tag or a
  // reminder of its own).
  function actOnSelection(name) {
    const indexes = [...pickedLines()].sort((a, b) => b - a);
    const pageIds = [...pickedPages()];
    const commentPairs = [...pickedComments()].map((key) => {
      const at = key.indexOf(':');
      return [Number(key.slice(0, at)), key.slice(at + 1)];
    });
    if (name === 'delete') {
      const count = indexes.length + pageIds.length + commentPairs.length;
      if (indexes.length) ctx.deleteLines(id, indexes);
      if (pageIds.length) ctx.deletePages(pageIds);
      if (commentPairs.length) ctx.deleteComments(id, commentPairs);
      selection.clear();
      ctx.note(COPY.shell.page.selection.deleted(count));
      onRefresh({ keepSelection: true });
      return;
    }
    // A comment in hand: it moves up or down among its line's comments, and in or
    // out under its line. It stays picked either way (his note of 1 Jan).
    if (commentPairs.length && (name === 'up' || name === 'down')) {
      const [lineIndex, commentId] = commentPairs[0];
      ctx.moveComment(id, lineIndex, commentId, name === 'up' ? -1 : 1);
      syncBar();
      onRefresh({ keepSelection: true });
      return;
    }
    if (commentPairs.length && (name === 'indent' || name === 'outdent')) {
      ctx.indentComments(id, commentPairs, name === 'indent' ? 1 : -1);
      syncBar();
      onRefresh({ keepSelection: true });
      return;
    }
    // A line in hand: it moves up or down among the lines. A comment is not in the
    // bar any more: it is one of the answers the line's own mark gives (his note of
    // 1 Jan, third round).
    if (indexes.length) {
      if (name === 'up' || name === 'down') {
        // The lines move and stay picked: the next press of the arrow is another
        // step for the same line (his note of 1 Jan).
        const landed = ctx.moveLines(id, indexes, name === 'up' ? -1 : 1) ?? indexes;
        selection.clear();
        for (const at of landed) selection.add(`line:${at}`);
        syncBar();
        onRefresh({ keepSelection: true });
        return;
      }
    }
    // The two arrows are about lines: they move the picked line one step in or out,
    // and they are only ever asked from the bar under that line.
    if (name === 'indent' || name === 'outdent') {
      ctx.indentLines(id, indexes, name === 'indent' ? 1 : -1);
      onRefresh({ keepSelection: true });
      return;
    }
    // A row of the tree in hand: the two marks that stand on the bar at rest act on
    // that row instead of on the page, and so does the delete that joins them. The
    // move mark is not in the bar any more (his note of 1 Jan, fourth round): a
    // child is moved from the ring's card, not from here.
    const first = pageIds[0] ?? id;
    if (name === 'tag') { ctx.openTagSheet(first); return; }
    if (name === 'when') { ctx.openWhenPanel(first, composer.buttonFor('when')); return; }
  }

  const menu = createInsertMenu({
    onPick: (name) => {
      // A page under this one: the tree he is looking at grows by a row.
      if (name === 'page') { ctx.addChild(id); onRefresh({ keepSelection: true }); return; }
      // Anything else is a line of that type: the field says so before the words
      // are typed, so Enter makes the thing he chose.
      composer.setMode(name);
    },
  });

  const composer = createComposer({
    onAdd: (line) => {
      ctx.writeLine(id, line);
      onRefresh({ keepSelection: true });
    },
    onInsert: () => menu.open(),
    // The bar's own buttons: the page's two while nothing is picked, and the same
    // two - plus the delete a marked row brings - on what is picked. Nothing else
    // stands on the bar at the foot (his note of 1 Jan, fourth round).
    onAction: (name, button) => {
      if (selection.size) { actOnSelection(name); return; }
      if (name === 'when') { askWhen(button); return; }
      if (name === 'tag') { ctx.openTagSheet(id); return; }
    },
  });

  // A tap on the page itself, away from anything that can be picked, puts the whole
  // selection away - picking a circle toggles one item, tapping outside lets them all
  // go (his note of 1 Jan).
  screen.addEventListener('pointerdown', (event) => {
    if (!selection.size) return;
    // Everything that can be picked, and everything that carries one: a line, the
    // comments hanging under it, a row of the tree, the bar and its panels. A tap
    // on any of them is theirs, not the page's (his note of 1 Jan).
    if (event.target.closest('.page-line-wrap, .page-tree-row, .page-composer, .page-type-menu, .page-insert, .page-home, .page-head, .page-rule-toggle')) return;
    selection.clear();
    syncBar();
    onRefresh({ keepSelection: true });
  });

  // A tap on another line - or on a comment - while a line is being typed: the tap
  // is taken here, before the blur rebuilds the screen under it, and the line it
  // landed on is opened once the first one has kept its words (his note of 1 Jan:
  // both must be editable, and nothing may jump).
  written.addEventListener('pointerdown', (event) => {
    const input = written.querySelector('.page-line-input');
    if (!input || input.contains(event.target)) return;
    const row = event.target.closest('.page-line');
    const words = event.target.closest('.page-line-text, .page-comment-text');
    if (!row || !words) return;
    event.preventDefault();
    event.stopPropagation();
    const index = Number(row.dataset.index);
    const commentId = words.classList.contains('page-comment-text')
      ? words.closest('.page-comment')?.dataset.commentId : null;
    input.blur();
    requestAnimationFrame(() => {
      if (commentId) editCommentAt(index, commentId);
      else editLineAt(index);
    });
  });

  const home = createPageHome({ onHome });
  composer.setHome(home.element);
  syncBar();

  // The page is the width of the screen, whatever the screen is (his note of 1 Jan,
  // third round: the lane the rail held is the page's now). The bar and the Home
  // mark are placed against it.
  const inner = document.createElement('div');
  inner.className = 'page-screen-inner';
  inner.append(body, composer, menu.element, types.element);
  screen.append(inner);
  // The last thing he opened answers a step of the browser's Back first: an open
  // menu or list of types is put away, and the page stays where it is.
  screen.takeStep = () => {
    if (!types.element.hidden) { types.close(); return true; }
    if (menu.element.hidden) return false;
    menu.close();
    return true;
  };
  // A screen that is taken off the page takes its running pieces with it: the menu
  // listens on the document and the Home mark keeps its own clock.
  screen.destroy = () => {
    menu.destroy();
    types.destroy();
    home.destroy();
  };
  return screen;
}
