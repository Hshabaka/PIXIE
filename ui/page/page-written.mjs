// PIXIE ui/pages/page-written: what is written on the page, one line at a time.
//
// Every line is a row of four things: the mark at its left that says what type it
// is, the words, the small arrow that folds what hangs under it, and the dot at its
// right that picks it. Tapping the words edits them where they are; tapping the
// mark opens the list of types; a task's box is still the switch that ticks it.
//
// A line can carry comments (his note of 1 Jan): faint boxes under it, each with
// its own time and its own circle, and they travel with the line wherever it moves.
// A line with a comment, or with lines hanging under it, wears the arrow that folds
// them away.

import { COPY } from '../copy.mjs';
import { createLineMark } from './page-line-mark.mjs';
import { createSelectDot } from './page-select-dot.mjs';
import { createIcon } from '../icons.mjs';
import { lineParts } from '../../features/pages/page-lines.mjs';
import { stampWords } from '../../features/pages/page-stamps.mjs';

export function createWritten(page, {
  onTick, onMark, onEdit, onSelect, onFold, onCommentPick, onCommentWrite, onCommentEdit,
  selected = new Set(), pickedComments = new Set(), folded = new Set(),
}) {
  const box = document.createElement('div');
  box.className = 'page-written';
  const lines = page.lines ?? [];
  const stamps = page.lineStamps ?? [];
  const depths = page.lineDepths ?? [];
  const commentsOf = page.lineComments ?? [];
  // A line written before the app kept a time for every line has none of its own;
  // it then wears the page's own last write, so the small grey line above it always
  // has something to say.
  const pageStamp = [...stamps].reverse().find((one) => Boolean(one)) ?? '';
  let number = 0;
  // What is hidden: a folded line takes its comments and the lines hanging under it
  // out of sight until it is opened again.
  let hiddenBelow = null;

  lines.forEach((line, index) => {
    const parts = lineParts(line);
    const type = parts.type;
    number = type === 'number' ? number + 1 : 0;
    const done = type === 'todo' && parts.done;
    const picked = selected.has(index);
    const depth = depths[index] ?? 0;
    const comments = commentsOf[index] ?? [];
    // A line under a folded line is folded with it.
    const hidden = hiddenBelow !== null && depth > hiddenBelow;
    if (hiddenBelow !== null && depth <= hiddenBelow) hiddenBelow = null;
    if (folded.has(index)) hiddenBelow = depth;

    const hasChildren = (lines[index + 1] !== undefined) && ((depths[index + 1] ?? 0) > depth);
    const canFold = hasChildren || comments.length > 0;

    const row = document.createElement('div');
    row.className = `page-line is-${type}${done ? ' is-done' : ''}${picked ? ' is-selected' : ''}`;
    row.dataset.index = String(index);
    const wrap = document.createElement('div');
    wrap.className = `page-line-wrap${picked ? ' is-selected' : ''}`;
    wrap.style.setProperty('--depth', String(depth));
    wrap.hidden = hidden;

    const mark = createLineMark(type, {
      number,
      done,
      onPress: () => (type === 'todo' ? onTick(index) : onMark(mark, index)),
      onHold: type === 'todo' ? () => onMark(mark, index) : null,
    });

    const main = document.createElement('div');
    main.className = 'page-line-main';
    const stamp = document.createElement('div');
    stamp.className = 'page-line-stamp';
    stamp.textContent = stampWords(stamps[index] ?? pageStamp);
    const text = document.createElement('div');
    text.className = 'page-line-text';
    text.tabIndex = 0;
    text.setAttribute('role', 'button');
    text.setAttribute('aria-label', COPY.shell.page.line.edit);
    text.textContent = parts.text;
    text.addEventListener('click', () => onEdit(index, wrap));
    text.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      onEdit(index, wrap);
    });
    main.append(text);

    const dot = createSelectDot({
      label: picked ? COPY.shell.page.line.deselect : COPY.shell.page.line.select,
      selected: picked,
      onToggle: (next) => {
        row.classList.toggle('is-selected', next);
        wrap.classList.toggle('is-selected', next);
        dot.setAttribute('aria-label', next ? COPY.shell.page.line.deselect : COPY.shell.page.line.select);
        onSelect(index, next);
      },
    });

    // The arrow beside the circle: it folds what hangs under this line - its
    // comments and the lines that stand under it (his notes of 1 Jan).
    if (canFold) {
      const fold = document.createElement('button');
      fold.type = 'button';
      fold.className = 'page-line-fold';
      fold.setAttribute('aria-label', COPY.shell.page.line.fold);
      fold.setAttribute('aria-expanded', folded.has(index) ? 'false' : 'true');
      fold.classList.toggle('is-folded', folded.has(index));
      fold.append(createIcon('chevron'));
      fold.addEventListener('click', () => onFold(index));
      row.append(mark, main, fold, dot);
    } else {
      row.append(mark, main, dot);
    }

    wrap.append(stamp, row);

    // The comments under the line: faint boxes, each with the time it was written
    // and its own circle to pick it with.
    if (comments.length && !folded.has(index)) {
      const list = document.createElement('div');
      list.className = 'page-line-comments';
      for (const comment of comments) {
        const one = document.createElement('div');
        one.className = `page-comment${pickedComments.has(`${index}:${comment.id}`) ? ' is-selected' : ''}`;
        one.dataset.commentId = comment.id;
        // A comment moved in or out stands further in, the way a line does.
        one.style.setProperty('--comment-depth', String(comment.depth ?? 0));
        const words = document.createElement('div');
        words.className = 'page-comment-text';
        if (!comment.text) {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'page-comment-input';
          input.autocomplete = 'off';
          input.placeholder = COPY.shell.page.line.commentPlaceholder;
          input.setAttribute('aria-label', COPY.shell.page.line.comment);
          const finish = (commit) => {
            if (input.dataset.done) return;
            input.dataset.done = '1';
            onCommentWrite(index, comment.id, commit ? input.value : '');
          };
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); finish(true); }
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
          });
          input.addEventListener('blur', () => finish(true));
          words.append(input);
          queueMicrotask(() => input.focus());
        } else {
          // A written comment is a line too: a tap on its words opens it for typing
          // (his note of 1 Jan).
          words.textContent = comment.text;
          words.tabIndex = 0;
          words.setAttribute('role', 'button');
          words.setAttribute('aria-label', COPY.shell.page.line.commentEdit);
          words.addEventListener('click', () => onCommentEdit(index, comment.id));
          words.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onCommentEdit(index, comment.id);
          });
        }
        const when = document.createElement('div');
        when.className = 'page-comment-time';
        when.textContent = stampWords(comment.time);
        one.append(words, when);
        if (comment.text) {
          const pick = createSelectDot({
            label: COPY.shell.page.line.commentPick,
            selected: pickedComments.has(`${index}:${comment.id}`),
            onToggle: (next) => {
              one.classList.toggle('is-selected', next);
              onCommentPick(index, comment.id, next);
            },
          });
          one.append(pick);
        }
        list.append(one);
      }
      wrap.append(list);
    }

    box.append(wrap);
  });

  box.hidden = lines.length === 0;
  return box;
}
