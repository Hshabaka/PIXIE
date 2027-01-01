// PIXIE ui/page/page-insert: the insert menu the slash opens
// The insert menu the composer's slash opens: the things that can go on a page,
// named the way Ultima names them. It is a menu of questions, not an editor - a
// pick closes it and hands the choice to the screen, which knows what this page
// can hold.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { createTypeGlyph } from './page-line-mark.mjs';

// The same list a line's own mark opens, in the same order, and one thing more:
// a page, which adds a row under the page he is on. Tag and time are not here -
// both stand on the right rail (his note of 31 Dec, fifth round).
const ITEMS = [
  { name: 'dash', label: COPY.shell.page.line.types.dash },
  { name: 'todo', label: COPY.shell.page.line.types.todo },
  { name: 'bullet', label: COPY.shell.page.line.types.bullet },
  { name: 'number', label: COPY.shell.page.line.types.number },
  { name: 'note', label: COPY.shell.page.line.types.note },
  { name: 'page', label: COPY.shell.page.insert.page, icon: 'plus' },
];

export function createInsertMenu({ onPick }) {
  const menu = document.createElement('div');
  menu.className = 'page-insert';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', COPY.shell.page.insert.label);
  for (const item of ITEMS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-insert-item';
    button.setAttribute('role', 'menuitem');
    // A type is shown by the mark its line actually wears, so the list and the
    // page never disagree about what a dash or a number looks like.
    button.append(
      item.icon ? createIcon(item.icon) : createTypeGlyph(item.name, { number: 1 }),
      document.createTextNode(item.label),
    );
    button.addEventListener('click', () => {
      menu.hidden = true;
      onPick(item.name);
    });
    menu.append(button);
  }
  // A tap anywhere else puts the menu away: it is a question, not a mode.
  const away = (event) => {
    if (menu.hidden || menu.contains(event.target)) return;
    menu.hidden = true;
  };
  document.addEventListener('pointerdown', away, true);
  return {
    element: menu,
    open() { menu.hidden = false; },
    close() { menu.hidden = true; },
    destroy() { document.removeEventListener('pointerdown', away, true); },
  };
}
