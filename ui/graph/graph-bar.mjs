// PIXIE ui/graph/graph-bar: what a picked group offers
// The bar's second face: what a picked group offers. It stands only while two
// or more dots are picked, in the same round buttons as the line filters, with
// the count of the group at its left. It is also what answers a dot carried up
// to the bar: the bar lights, opens and ticks as the hand reaches each button.
import { COPY, MARKS } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

export function createBarGroup({
  filterBar, filterButtons, getPicked, setPicked, getController, getCanvas,
  kindOfId, onAction, tick, setMoveSet,
}) {
  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'graph-actions';
  actionsGroup.hidden = true;
  filterBar.append(actionsGroup);
  const countBadge = document.createElement('span');
  countBadge.className = 'graph-count';
  countBadge.hidden = true;
  actionsGroup.append(countBadge);

  // The bar's buttons for a picked group, in the same round shape as the
  // filters: the same actions, for every dot that was picked.
  const actionButtons = [];
  function actionButton(name, label, content) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'graph-filter is-action';
    element.dataset.barAction = name;
    element.setAttribute('aria-label', label);
    if (content.icon) element.append(createIcon(content.icon));
    else element.textContent = content.text;
    element.addEventListener('click', () => onAction(name));
    actionsGroup.append(element);
    actionButtons.push({ name, element });
  }
  actionButton('tag', COPY.graph.bar.tag, { text: MARKS.tag });
  actionButton('move', COPY.graph.bar.move, { icon: 'move' });
  actionButton('delete', COPY.graph.bar.delete, { icon: 'delete' });

  function syncPicked() {
    // Only a group is drawn as one: a single held dot is already wearing its own
    // buttons, and a second ring around it would say nothing new.
    getController()?.setPicked(getPicked().size >= 2 ? [...getPicked()] : []);
    countBadge.hidden = getPicked().size < 2;
    countBadge.textContent = String(getPicked().size);
  }
  function showActions() {
    const kinds = [...getPicked()].map(kindOfId);
    const allTags = kinds.every((kind) => kind === 'tag');
    const list = allTags ? ['delete'] : ['tag', 'move', 'delete'];
    for (const button of actionButtons) button.element.hidden = !list.includes(button.name);
    for (const item of filterButtons) item.element.hidden = true;
    actionsGroup.hidden = false;
    // The bar says it is holding a group: the glow and the size of the drag, at
    // rest, and one bloom the moment the second dot makes it a group.
    filterBar.classList.add('is-picked');
    filterBar.classList.remove('is-bloom');
    void filterBar.offsetWidth;
    filterBar.classList.add('is-bloom');
    syncPicked();
  }
  function closeActions() {
    if (actionsGroup.hidden) return;
    actionsGroup.hidden = true;
    filterBar.classList.remove('is-picked');
    filterBar.classList.remove('is-bloom');
    for (const item of filterButtons) item.element.hidden = false;
    setPicked(new Set());
    syncPicked();
    setMoveSet(null);
  }
  function togglePick(id) {
    const kind = kindOfId(id);
    if (kind !== 'page' && kind !== 'tag') return;
    if (getPicked().has(id)) getPicked().delete(id); else getPicked().add(id);
    tick();
    if (getPicked().size < 2) { closeActions(); return; }
    showActions();
  }

  // The bar's own box in the picture's coordinates: the canvas fills the stage,
  // so the bar's place on the screen is the same place on the picture.
  function overBar(point) {
    if (!point) return false;
    const bar = filterBar.getBoundingClientRect();
    const box = getCanvas().getBoundingClientRect();
    const pad = 10;
    return point.x >= (bar.left - box.left) - pad && point.x <= (bar.right - box.left) + pad
      && point.y >= (bar.top - box.top) - pad && point.y <= (bar.bottom - box.top) + pad;
  }

  // The one button of the bar a carried dot is over. The boxes are read from the
  // page, so the same code answers for the filters and for the picked group's
  // actions, whichever face the bar is wearing, and for the count chip between
  // them it simply answers nothing.
  function barButtonAt(point) {
    if (!point) return null;
    const box = getCanvas().getBoundingClientRect();
    const x = box.left + point.x;
    const y = box.top + point.y;
    for (const button of filterBar.querySelectorAll('button')) {
      if (button.hidden) continue;
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return button;
    }
    return null;
  }
  // Note 73: the button the dot has reached lights up and the phone ticks once
  // for it, so the drop says what it will do before it is let go. The light moves
  // with the hand from button to button and never stands on two at once.
  let barHot = null;
  function lightBarButton(button) {
    if (button === barHot) return;
    if (barHot) barHot.classList.remove('is-target');
    barHot = button;
    if (!barHot) return;
    barHot.classList.add('is-target');
    tick();
  }
  return {
    element: actionsGroup,
    sync: syncPicked,
    show: showActions,
    close: closeActions,
    togglePick,
    overBar,
    buttonAt: barButtonAt,
    lightTarget: lightBarButton,
  };
}
