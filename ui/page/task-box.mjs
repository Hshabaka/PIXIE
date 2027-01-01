// PIXIE ui/page/task-box: the ring task mark and the check beside a finished name
// The task mark, and the check that stands beside a finished name.
//
// His model of 1 Jan, reshaped the same day: one mark, the same shape everywhere -
// in a page's header, in the rows of a tree, in the circles on Home, on the Task
// row of a tag's card. The shape is a ring: he chose it out of six in the mockup,
// because it is the circle the dots and the Home circles already wear. It carries
// no tick inside it: a finished mark is the check's own quiet green laid in, and
// the check itself stands beside the name the mark belongs to. A mark with a
// count beside it belongs to a page that only holds tasks: 0/n is the red edge,
// part of the way is the green edge, all the way is the quiet green.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createTaskBox({
  done = false, partial = false, size = 13, label = '', onPress = null, pressAs = 'button',
} = {}) {
  // Inside a row the box cannot be a button of its own - a row is already one -
  // so it is the same mark wearing the button's role, as the row's arrow does.
  const asSpan = Boolean(onPress) && pressAs === 'span';
  const element = document.createElement(onPress && !asSpan ? 'button' : 'span');
  if (onPress && !asSpan) element.type = 'button';
  if (asSpan) {
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
  }
  element.className = 'task-box';
  if (partial) element.classList.add('is-partial');
  if (done) element.classList.add('is-done');
  element.style.setProperty('--box-size', `${size}px`);
  if (label) {
    element.setAttribute('aria-label', label);
    element.title = label;
  } else {
    element.setAttribute('aria-hidden', 'true');
  }
  if (onPress) {
    element.setAttribute('aria-pressed', done ? 'true' : 'false');
    // A box inside a row opens nothing: the press belongs to the box alone.
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      onPress();
    });
    if (asSpan) {
      element.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onPress();
      });
    }
  }
  return element;
}

// The check beside a finished name: the same circle in every place a finished
// name is drawn - the page's header, a row of the tree, a circle on Home.
export function createNameCheck({ size = 15, glyph = 12, label = COPY.shell.page.task.done } = {}) {
  const check = document.createElement('span');
  check.className = 'name-check';
  check.style.setProperty('--check-size', `${size}px`);
  check.style.setProperty('--check-glyph', `${glyph}px`);
  check.setAttribute('role', 'img');
  check.setAttribute('aria-label', label);
  check.append(createIcon('check'));
  return check;
}
