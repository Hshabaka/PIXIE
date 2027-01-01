// PIXIE ui/tag-menu: the tags a page can carry, as a list. One row a tag: its
// mark where the '#' would stand (its own icon when it wears one), its name, and
// a check on the right while the page carries it. It replaced the cloud of chips
// (his note of 1 Jan: the menu looked unprofessional): a row is the same shape
// whatever the name is, so the list reads as one column and never wraps raggedly.
//
// The row writes nothing itself: it says which tag was flipped, and the screen
// that owns the draft decides what that means.
import { COPY, MARKS } from '../copy.mjs';
import { tagColorToken } from '../../features/pages/page-visuals.mjs';
import { ICON_PATHS, createIcon } from '../icons.mjs';

export function createTagMenu(tags, selected, onToggle) {
  const list = document.createElement('div');
  list.className = 'tag-menu';
  if (!tags.length) {
    const empty = document.createElement('p');
    empty.className = 'tag-menu-empty';
    empty.textContent = COPY.shell.tags.empty;
    list.append(empty);
    return list;
  }
  for (const tag of tags) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'tag-menu-row';
    row.setAttribute('role', 'checkbox');
    const mark = document.createElement('span');
    mark.className = 'tag-menu-mark';
    mark.dataset.tagColor = tagColorToken(tag.color);
    // Note 74, kept: a tag that wears an icon shows it where the '#' would stand.
    if (tag.icon && ICON_PATHS[tag.icon]) mark.append(createIcon(tag.icon));
    else mark.textContent = MARKS.tag;
    const name = document.createElement('span');
    name.className = 'tag-menu-name';
    name.textContent = String(tag.name ?? '').trim();
    const check = document.createElement('span');
    check.className = 'tag-menu-check';
    check.append(createIcon('check'));
    row.append(mark, name, check);
    const paint = () => {
      const on = selected.has(tag.id);
      row.classList.toggle('is-on', on);
      row.setAttribute('aria-checked', String(on));
    };
    paint();
    row.addEventListener('click', () => {
      onToggle(tag.id);
      paint();
    });
    list.append(row);
  }
  return list;
}
