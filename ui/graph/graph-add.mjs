// PIXIE ui/graph/graph-add: the corner add control
// The corner's one control: a tap adds the kind he chose last, a long press
// offers the two kinds and the one he picks is what a tap adds from then on. A
// new page goes under the dot the ring is standing around, or under the Home of
// the view when no ring is open.
import { COPY, MARKS } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createAddButton({ getRingTarget, getRoot, kindOfId, onAdd }) {
  // A new dot, from the corner of the picture: the one control that is not about
  // the dots already there. A tap adds whichever kind was chosen last; a long
  // press offers the two kinds, and the one he picks is what a tap adds from then
  // on.
  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'graph-add';
  addButton.setAttribute('aria-label', COPY.graph.add.label);
  addButton.append(createIcon('plus'));
  const addMenu = document.createElement('div');
  addMenu.className = 'graph-add-menu';
  addMenu.hidden = true;
  addMenu.setAttribute('role', 'menu');
  let addKind = 'page';
  const addChoices = [
    { kind: 'page', label: COPY.graph.add.page, icon: 'plus' },
    { kind: 'tag', label: COPY.graph.add.tag, text: MARKS.tag },
  ];
  for (const choice of addChoices) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'graph-add-choice';
    item.dataset.addKind = choice.kind;
    item.setAttribute('role', 'menuitemradio');
    if (choice.icon) item.append(createIcon(choice.icon));
    else item.textContent = choice.text;
    const label = document.createElement('span');
    label.textContent = choice.label;
    item.append(label);
    item.addEventListener('click', () => {
      addKind = choice.kind;
      for (const one of addMenu.children) one.setAttribute('aria-checked', String(one.dataset.addKind === addKind));
      closeMenu();
    });
    addMenu.append(item);
  }
  function openMenu() {
    for (const one of addMenu.children) one.setAttribute('aria-checked', String(one.dataset.addKind === addKind));
    addMenu.hidden = false;
    addButton.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    if (addMenu.hidden) return;
    addMenu.hidden = true;
    addButton.setAttribute('aria-expanded', 'false');
  }
  let addTimer = 0;
  let addPressedLong = false;
  addButton.setAttribute('aria-expanded', 'false');
  addButton.addEventListener('pointerdown', () => {
    addPressedLong = false;
    if (addTimer) clearTimeout(addTimer);
    addTimer = setTimeout(() => {
      addTimer = 0;
      addPressedLong = true;
      openMenu();
    }, 420);
  });
  for (const done of ['pointerup', 'pointerleave', 'pointercancel']) {
    addButton.addEventListener(done, () => { if (addTimer) { clearTimeout(addTimer); addTimer = 0; } });
  }
  addButton.addEventListener('click', () => {
    if (addPressedLong) { addPressedLong = false; return; }
    if (!addMenu.hidden) { closeMenu(); return; }
    // A new page goes under the dot the ring is standing around; with no ring
    // open it goes under the Home of the view, as it always did. A tag is not a
    // place for a page, so a held tag falls back to the Home of the view too.
    const parentId = addKind === 'page' && getRingTarget() && kindOfId(getRingTarget()) === 'page' ? getRingTarget() : getRoot();
    onAdd({ parentId, kind: addKind });
  });
  return {
    button: addButton,
    menu: addMenu,
    close: closeMenu,
    open: openMenu,
  };
}
