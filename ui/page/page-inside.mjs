// PIXIE ui/page/page-inside: what hangs under the page, as a tree
// What hangs under the page, drawn as the tree it is: the page itself as the root
// of the list, then its children under it, joined by the lines Ultima draws -
// a smooth curve out of each parent's dot into its children, and a spine joining
// the children of one parent (see ui/tree-lines.mjs). The page's own dot is the
// larger one, a child's dot half its size, as in the app he pointed at.
//
// His note of 31 Dec, fifth round: the rows take the style of the app he pointed
// at (screenshot 327029015) - the tag as a pill, the clock, the bell and the
// repeat as soft glowing marks beside the row's own arrow, and no date line under
// the name, so the row stays one line tall. The arrow opens and closes the rows
// that hang under that child, which stand open until he closes them. The circle at
// the right picks the row, and it picks any row of the page, not only the first.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { createSelectDot } from './page-select-dot.mjs';
import { tagColorToken } from '../../features/pages/page-visuals.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';
import { taskTagIds, taskTally } from '../../features/pages/page-task.mjs';
import { createTaskBox, createNameCheck } from './task-box.mjs';
import { paintTreeLines } from '../outline/tree-lines.mjs';

// The colour a page's dot wears: the colour of the first tag it carries, the same
// colour the picture gives that tag, and a plain dot when it carries none.
function pageColor(tagsById, page) {
  for (const tagId of page.tags ?? []) {
    const tag = tagsById.get(tagId);
    if (tag) return tagColorToken(tag.color);
  }
  return 'neutral';
}

function childrenOf(state, page) {
  return state.pages
    .filter((one) => !one.deleted && one.parentId === page.id)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function name(text) {
  const label = document.createElement('span');
  label.className = 'page-tree-name';
  label.textContent = text;
  return label;
}

// The tags a page carries, as the pills the app he pointed at draws.
function tagPills(tagsById, page) {
  const wrap = document.createElement('span');
  wrap.className = 'page-tree-tags';
  for (const tagId of page.tags ?? []) {
    const tag = tagsById.get(tagId);
    if (!tag) continue;
    const pill = document.createElement('span');
    pill.className = 'page-tree-tag';
    // The token goes where theme.css reads it (data-tag-color), so the pill wears
    // the very colour the tag wears on the picture and in the sheet.
    pill.dataset.tagColor = tagColorToken(tag.color);
    pill.textContent = `# ${tag.name}`;
    wrap.append(pill);
  }
  return wrap;
}

// When the page is, as marks rather than as a line of words: the clock for its
// date, the bell for its reminder and the arrows for its repeat. Nothing is drawn
// for a page that has none of them.
function whenMarks(page) {
  const wrap = document.createElement('span');
  wrap.className = 'page-tree-when';
  if (page.date) wrap.append(createIcon('date'));
  if (page.reminderAt) wrap.append(createIcon('reminder'));
  if (page.repeat) wrap.append(createIcon('repeat'));
  return wrap;
}

// One row of the tree. `sub` is what hangs under this row, when anything does: the
// arrow beside the marks opens and closes it.
function rowOf(page, {
  depth, isRoot = false, sub = null, onOpen, onSelect, selected, tagsById, onLayout,
  state, taskIds, onTaskDone,
}) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = `page-tree-row${isRoot ? ' is-root' : ''}`;
  element.style.setProperty('--d', String(depth));
  if (isRoot) element.tabIndex = -1;
  else element.addEventListener('click', () => onOpen(page.id));

  const pip = document.createElement('span');
  pip.className = 'page-tree-dot';
  // A page with no tag of its own wears the quiet grey of the column, not the
  // near-white a neutral tag maps to (his note of 1 Jan, fifth round).
  const pipToken = pageColor(tagsById, page);
  if (pipToken && pipToken !== 'neutral') pip.dataset.tagColor = pipToken;
  // The row's task mark: a task page wears its own box, a page that only holds
  // task pages wears the box with the count of how many inside are done. The
  // check a finished page carries stands beside its name.
  const tally = state ? taskTally(state, page, taskIds) : { task: false, holds: 0 };
  const marks = whenMarks(page);
  if (tally.task) {
    marks.append(createTaskBox({
      done: tally.done,
      size: 13,
      label: tally.done ? COPY.shell.page.task.reopen : COPY.shell.page.task.finish,
      onPress: onTaskDone ? () => onTaskDone(page.id, !tally.done) : null,
      pressAs: 'span',
    }));
  } else if (tally.holds) {
    const hold = document.createElement('span');
    hold.className = 'page-tree-hold';
    const all = tally.holdsDone === tally.holds;
    hold.append(createTaskBox({
      done: all,
      partial: !all && tally.holdsDone > 0,
      size: 13,
      label: COPY.shell.page.task.count(tally.holdsDone, tally.holds),
    }));
    const count = document.createElement('span');
    count.className = 'page-tree-count';
    count.textContent = `${tally.holdsDone}/${tally.holds}`;
    count.setAttribute('aria-hidden', 'true');
    hold.append(count);
    marks.append(hold);
  }
  element.append(pip, name(pageTitle(page)));
  if (tally.task && tally.done) element.append(createNameCheck({ size: 15, glyph: 11 }));
  element.append(tagPills(tagsById, page));
  // The check and the tags stand against the name; the spacer takes the room so
  // the marks keep the right edge (his note of 1 Jan: the check is not flung to
  // the far side of the row).
  const spacer = document.createElement('span');
  spacer.className = 'page-tree-spacer';
  element.append(spacer, marks);

  if (sub) {
    const toggle = document.createElement('span');
    toggle.className = 'page-tree-toggle';
    toggle.setAttribute('role', 'button');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', COPY.shell.page.tree.close(pageTitle(page)));
    toggle.append(createIcon('chevron'));
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      sub.hidden = !sub.hidden;
      const open = !sub.hidden;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.classList.toggle('is-closed', !open);
      toggle.setAttribute('aria-label', open
        ? COPY.shell.page.tree.close(pageTitle(page))
        : COPY.shell.page.tree.open(pageTitle(page)));
      // A branch that opens or closes changes which rows are on screen, so the
      // lines are drawn again for the rows that are left.
      onLayout?.();
    });
    element.append(toggle);
  }

  if (!isRoot) {
    const picked = selected.has(page.id);
    const pick = createSelectDot({
      label: picked ? COPY.shell.page.selection.unpick : COPY.shell.page.selection.pick,
      selected: picked,
      onToggle: (next) => {
        element.classList.toggle('is-selected', next);
        pick.setAttribute('aria-label', next ? COPY.shell.page.selection.unpick : COPY.shell.page.selection.pick);
        onSelect?.(page.id, next);
      },
    });
    element.append(pick);
    if (picked) element.classList.add('is-selected');
  }
  return element;
}

// A row and everything under it, in the order they are drawn.
function branch(state, page, depth, options) {
  const kids = childrenOf(state, page);
  let sub = null;
  if (kids.length) {
    sub = document.createElement('div');
    sub.className = 'page-tree-branch';
    for (const kid of kids) sub.append(...branch(state, kid, depth + 1, options));
  }
  return [rowOf(page, { depth, sub, ...options }), sub].filter(Boolean);
}

export function createPageInside(state, page, {
  onOpen, onSelect, selected = new Set(), onTaskDone,
}) {
  const box = document.createElement('div');
  box.className = 'page-inside';
  const kids = childrenOf(state, page);
  const tagsById = new Map((state.tags ?? []).map((tag) => [tag.id, tag]));
  let tree = null;
  // The branch lines are drawn from the rows that are on screen, measured from
  // their dots, so they are drawn after the rows are built and again whenever a
  // branch opens or closes.
  const paint = () => {
    if (!tree) return;
    paintTreeLines(tree, {
      rows: () => Array.from(tree.querySelectorAll('.page-tree-row')),
      dotOf: (row) => row.querySelector('.page-tree-dot'),
      childrenOf: (row) => {
        const under = row.nextElementSibling;
        if (!under || !under.classList.contains('page-tree-branch')) return [];
        return Array.from(under.querySelectorAll(':scope > .page-tree-row'));
      },
    });
  };
  const taskIds = taskTagIds(state);
  const options = {
    onOpen, onSelect, selected, tagsById, onLayout: paint, state, taskIds, onTaskDone,
  };

  if (kids.length) {
    tree = document.createElement('div');
    tree.className = 'page-tree';
    tree.append(rowOf(page, { depth: 0, isRoot: true, ...options }));
    // The page's own children sit in a branch of their own, like every other
    // row's: the lines are drawn from a row to the branch that follows it.
    const top = document.createElement('div');
    top.className = 'page-tree-branch';
    for (const kid of kids) top.append(...branch(state, kid, 1, options));
    tree.append(top);
    box.append(tree);
    paint();
  }

  box.hidden = box.childElementCount === 0;
  return box;
}
