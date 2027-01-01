// PIXIE ui/page/page-composer: the bar a line is written in
// The bar at the foot of the page: the field a line is written in, the page's own
// two actions at its right end, and - while something is picked - the row of
// actions for what is picked, with how many at its left.
//
// His note of 1 Jan, third round: the rail that floated on the right edge is gone
// and its actions come down here, under the thumb, so the page takes the width it
// gave away. Two things changed with the move: the arrows read left to right, out
// then in, up then down, because that is the order a row is read in; and the C
// left the row for the list a line's own mark opens, where he said a comment is
// easier to reach. Delete keeps the far end: it is the one action that cannot be
// taken back.
//
// The field itself has two moods, and only two: a line of text, or a task - a line
// with a box in front of it (his note of 31 Dec, second round). The slash menu
// chooses which, and the field says which it is in, so what Enter will make is
// never a guess.
//
// His note of 1 Jan, fourth round: the bar no longer turns itself into a row of
// arrows. A line's own actions moved to the small bar under the line
// (page-line-bar.mjs), so the bar at the foot is always the same bar - the slash,
// the field, the page's two marks and the Home mark - and the only thing that ever
// joins them is one delete. His note of 1 Jan, fifth round, gave it one place in
// both cases: the left end of the row of marks, so the row reads delete, clock,
// tag, Home from the left. It stands there while more than one row is in hand, and
// while a row of the tree is marked. With nothing marked, or with one line alone
// (whose own small bar carries its delete), the bar carries no delete at all.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { withType } from '../../features/pages/page-lines.mjs';

// What the bar's right end carries, in the order it carries it: the page's two
// marks, which stand there whatever is picked - they act on the page at rest and on
// the marked row of the tree. A line's actions are not here any more (his note of
// 1 Jan, fourth round), and neither is the delete: it is one button of its own,
// first in the row (his note of 1 Jan, fifth round).
const ACTIONS = [
  {
    name: 'when', label: COPY.shell.page.bar.when, icon: 'date', states: ['page', 'pages', 'lines', 'comments'],
  },
  {
    name: 'tag', label: COPY.shell.page.bar.tag, icon: 'tag', states: ['page', 'pages', 'lines', 'comments'],
  },
];

export function createComposer({ onAdd, onInsert, onAction }) {
  const form = document.createElement('form');
  form.className = 'page-composer';

  const insert = document.createElement('button');
  insert.type = 'button';
  insert.className = 'page-composer-insert';
  insert.textContent = COPY.shell.page.insert.mark;
  insert.setAttribute('aria-label', COPY.shell.page.insert.label);
  insert.addEventListener('click', () => onInsert(insert));

  // The box that says the next line will be a task: it stands where the task's own
  // box will stand on the page, so the field reads as the line it is about to make.
  const box = document.createElement('span');
  box.className = 'page-composer-box';
  box.hidden = true;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'page-composer-input';
  input.autocomplete = 'off';

  // The delete that takes everything in hand: one button, one place, at the left
  // end of the row of marks (his note of 1 Jan, fifth round). It stands there while
  // more than one row is in hand, and while a row of the tree is marked; one line's
  // own delete is the small bar's, under the line.
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'page-composer-delete';
  deleteBtn.setAttribute('aria-label', COPY.shell.page.selection.deletePicked);
  deleteBtn.append(createIcon('delete'));
  deleteBtn.hidden = true;
  deleteBtn.addEventListener('click', () => onAction('delete', deleteBtn));

  // The bar's right end: the marks for what is in hand, with the delete first in the
  // row while it is there; how many are picked stands at the bar's far left.
  const actions = document.createElement('div');
  actions.className = 'page-composer-actions';
  const count = document.createElement('span');
  count.className = 'page-composer-count';
  count.hidden = true;
  const row = document.createElement('div');
  row.className = 'page-composer-buttons';
  row.append(deleteBtn);
  const buttons = new Map();
  for (const action of ACTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-composer-btn';
    button.dataset.action = action.name;
    button.setAttribute('aria-label', action.label);
    button.append(createIcon(action.icon));
    button.addEventListener('click', () => onAction(action.name, button));
    buttons.set(action.name, button);
    row.append(button);
  }
  actions.append(row);
  form.append(count, insert, box, input, actions);

  let mode = 'dash';
  function paint() {
    const task = mode === 'todo';
    form.classList.toggle('is-task', task);
    box.hidden = !task;
    input.placeholder = task ? COPY.shell.page.writeTask : COPY.shell.page.write;
    input.setAttribute('aria-label', task ? COPY.shell.page.writeTaskLabel : COPY.shell.page.writeLabel);
    form.dataset.type = mode;
  }
  paint();

  // One way to add a line, whatever asks for it: the form's own submit, and the
  // Enter key in the field, which is the key a thumb reaches for.
  function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    onAdd(withType(text, mode));
    setMode('dash');
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    send();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send();
  });

  function setMode(next) {
    mode = next || 'dash';
    paint();
  }

  // What is in hand decides the bar's face, and nothing else does. A separator is
  // not needed: a page's actions and a line's never show together.
  form.setSelection = ({ lines = 0, pages = 0, comments = 0 } = {}) => {
    const state = lines > 0 ? 'lines' : comments > 0 ? 'comments' : pages > 0 ? 'pages' : 'page';
    const rows = lines + comments;
    const picked = rows + pages;
    // The field stays where it is while something is picked, but the keyboard must
    // not stay open in it: a pick is made with the eye and the thumb, not the keys.
    if (picked > 0 && document.activeElement === input) input.blur();
    for (const action of ACTIONS) {
      buttons.get(action.name).hidden = !action.states.includes(state);
    }
    // The small bar under a line carries the delete while that one row is all that
    // is in hand. Everywhere else with something in hand - more than one row, or a
    // row of the tree - the delete stands at the left end of the marks (his note of
    // 1 Jan, fifth round).
    const barOwnsDelete = rows === 1 && pages === 0;
    deleteBtn.hidden = picked === 0 || barOwnsDelete;
    // The count says how many while more than one is in hand, and only then.
    count.hidden = picked < 2;
    count.textContent = picked < 2 ? '' : COPY.shell.page.selection.count(picked);
  };

  form.buttonFor = (name) => buttons.get(name) ?? null;
  // The Home mark stands at the bar's right end, in the page's bottom corner, where
  // it always stood - off the rows and off the bar now that the page is as wide as
  // the screen (his note of 1 Jan, third round).
  form.setHome = (element) => {
    form.append(element);
  };
  form.focusField = () => input.focus();
  form.setMode = (next) => {
    setMode(next);
    input.focus();
  };
  form.setSelection({});
  return form;
}
