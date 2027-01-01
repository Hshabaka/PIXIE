// PIXIE ui/page/page-head: the top of the page
// The top of the page: its name at the left with the tags it carries beside it,
// and at the right when it is - the day, its hour, and the two marks a page wears
// only while they are on.
//
// His note of 31 Dec: the word PAGE is gone and the name is the first thing on the
// page; the date sits beside the name instead of in a chip row.
//
// His note of the second round: the day and the marks are read, never tapped - so
// they are plain marks here, each still saying what it is to a reader who cannot
// see it. The name itself is tapped and typed, now that no Edit button stands on
// the rail (his note of the fourth round).
//
// His note of the third round: the tags move up beside the name, level with the
// lower half of it, smaller, thinner and lighter, each in its own colour; the hour
// is words, not a clock mark, and a page with no hour says nothing about time; the
// reminder and the repeat stand only while they are on, in the mark's own green.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { whenParts } from '../../features/pages/page-when.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';
import { isTaskPage } from '../../features/pages/page-task.mjs';
import { createTaskBox, createNameCheck } from './task-box.mjs';
import { createPageTagLine } from './page-tag-line.mjs';

export function createPageHead(state, page, { onEditTitle, onToggleTask } = {}) {
  const head = document.createElement('div');
  head.className = 'page-head';

  // The name and its tags are one line: the tags ride at the name's foot rather
  // than taking a line of their own under it.
  const name = document.createElement('div');
  name.className = 'page-head-name';
  // The name is tapped and typed in place: the page is the only place its own
  // fields are edited now (his note of 31 Dec, fourth round addition).
  const title = document.createElement('h1');
  title.className = 'page-screen-title';
  title.tabIndex = 0;
  title.setAttribute('role', 'button');
  title.setAttribute('aria-label', COPY.shell.page.title.edit);
  title.textContent = pageTitle(page);
  if (onEditTitle) {
    title.addEventListener('click', () => onEditTitle(head));
    title.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onEditTitle(head);
    });
  }
  // A finished task page says so twice: its name is struck, and the check stands
  // beside the name rather than inside the box (his note of 1 Jan).
  const task = isTaskPage(state, page);
  const done = task && page.taskDone === true;
  if (done) title.classList.add('is-done');
  const titleWrap = document.createElement('span');
  titleWrap.className = 'page-title-wrap';
  titleWrap.append(title);
  if (done) titleWrap.append(createNameCheck());
  name.append(titleWrap, createPageTagLine(state, page));
  head.append(name);

  const when = whenParts(page, COPY.date.when);
  const cluster = document.createElement('div');
  cluster.className = 'page-when';
  // The day reads as a day, and the hour beside it as words: a page with no hour
  // shows nothing where the hour would stand.
  if (when.day) {
    const day = document.createElement('span');
    day.className = 'page-when-day';
    day.textContent = when.day;
    cluster.append(day);
  }
  if (when.time) {
    const time = document.createElement('span');
    time.className = 'page-when-time';
    time.textContent = when.time;
    cluster.append(time);
  }
  // The task page's box stands between the hour and the bell, and only a task page
  // carries one: press it and the page is finished.
  if (task) {
    const wrap = document.createElement('span');
    wrap.className = 'page-head-task';
    wrap.append(createTaskBox({
      done,
      size: 20,
      label: done ? COPY.shell.page.task.reopen : COPY.shell.page.task.finish,
      onPress: onToggleTask ? () => onToggleTask(!done) : null,
    }));
    cluster.append(wrap);
  }
  // Only what is on is shown, and it is shown in green: a mark that is not there
  // says nothing, so a page with neither carries no marks at all.
  const marks = [
    when.reminder && ['reminder', COPY.shell.page.marks.reminder],
    when.repeat && ['repeat', COPY.shell.page.marks.repeat(when.repeat)],
  ].filter(Boolean);
  for (const [icon, label] of marks) {
    const mark = document.createElement('span');
    mark.className = 'page-when-mark';
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', label);
    mark.title = label;
    mark.append(createIcon(icon));
    cluster.append(mark);
  }
  cluster.hidden = cluster.childElementCount === 0;
  head.append(cluster);
  return head;
}
