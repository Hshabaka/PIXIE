// PIXIE ui/pages/page-type-menu: the list a line's mark opens - Dash, To-do,
// Bullet, Number, Note - with the type the line already has marked as the one in
// force (his note of 31 Dec, fourth round). Star stands in the app he pointed at
// and he said to leave it out.
//
// One answer in the list is not a type: a comment under the line. The bar at the
// foot lost its C for it, because he said this is easier (his note of 1 Jan, third
// round), so the list carries it under a rule of its own.
//
// The list stands over the page where the mark is, and a tap anywhere else puts
// it away. It is built once per page and moved to whichever mark asked for it.
import { COPY } from '../copy.mjs';
import { LINE_TYPES } from '../../features/pages/page-lines.mjs';
import { createTypeGlyph } from './page-line-mark.mjs';

export function createTypeMenu({ onPick, onComment }) {
  const menu = document.createElement('div');
  menu.className = 'page-type-menu';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  const words = COPY.shell.page.line;
  const buttons = new Map();
  for (const type of LINE_TYPES) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'page-type-item';
    item.setAttribute('role', 'menuitem');
    item.append(createTypeGlyph(type, { number: 1 }), document.createTextNode(words.types[type]));
    item.addEventListener('click', () => { close(); onPick(type); });
    buttons.set(type, item);
    menu.append(item);
  }

  // The comment, at the end of the list and under its own rule: it does not change
  // what the line is, it adds something under it.
  const comment = document.createElement('button');
  comment.type = 'button';
  comment.className = 'page-type-item is-comment';
  comment.setAttribute('role', 'menuitem');
  const letter = document.createElement('span');
  letter.className = 'page-line-glyph is-comment';
  letter.textContent = 'C';
  comment.append(letter, document.createTextNode(words.comment));
  comment.addEventListener('click', () => { close(); onComment(); });
  menu.append(comment);

  let anchor = null;
  function place() {
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(8, rect.left - 6)}px`;
    menu.style.top = `${rect.bottom + 6}px`;
    // A mark near the foot of the screen puts the list above itself instead.
    const height = menu.getBoundingClientRect().height;
    if (rect.bottom + 6 + height > window.innerHeight - 8) {
      menu.style.top = `${Math.max(8, rect.top - height - 6)}px`;
    }
  }

  function outside(event) {
    if (menu.hidden) return;
    if (menu.contains(event.target) || anchor?.contains(event.target)) return;
    close();
  }

  function close() {
    menu.hidden = true;
    anchor = null;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onKey, true);
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
  }

  function open(mark, current) {
    anchor = mark;
    for (const [type, item] of buttons) {
      item.classList.toggle('is-on', type === current);
      item.setAttribute('aria-checked', type === current ? 'true' : 'false');
    }
    menu.hidden = false;
    place();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', onKey, true);
  }

  menu.close = close;
  menu.destroy = () => { close(); menu.remove(); };
  return { element: menu, open, close, destroy: () => menu.destroy() };
}
