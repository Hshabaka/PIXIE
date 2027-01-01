// PIXIE ui/app/panel: the two things that can stand over the picture
// The two things that can stand over the picture, and the one slot each keeps:
// the page a dropped dot opens (a screen of its own, ui/pages/page-screen.mjs),
// and the sheet both editors are built on (a card over whatever is behind it).
// A sheet stands over a page without taking it away, so a save from the page's
// own editor comes back to the page it was editing; either one closes with
// close(), which is what a step back asks for.
//
// The browser's own Back - a phone's swipe, a mouse's Back button - is a step of
// the same walk, not a way out of it: every layer standing here keeps an entry in
// the history (panel-history.mjs), so the system Back closes the question, then
// the sheet, then takes one page off the walk, and only the page he started on
// leaves for the picture.
import { COPY } from '../copy.mjs';
import { createPageScreen } from '../page/page-screen.mjs';
import { createOverlayHistory } from './panel-history.mjs';

export function createPanels(ctx) {
  // The page standing over the picture, and the sheet over that. Either may be
  // null, and they are closed in the order they were opened.
  let screen = null;
  let sheet = null;
  // The dim layer a sheet stands on: a tap anywhere on it puts the sheet away.
  let sheetBackdrop = null;
  // The pages walked inside the screen, the one showing last. Back takes one step
  // off it (his note of 31 Dec): from a page's child back to the page it hangs
  // under, and only the page the walk started from leaves for the picture.
  let trail = [];
  // The walk as the browser's own history holds it.
  const steps = createOverlayHistory();

  // Back out of an open popup is the picture he opened it from: one step, and
  // only when nothing was standing there already.
  function recordStep() {
    if (!screen && !sheet) ctx.pushStep();
  }

  // One page of the walk on screen, built from the page as it is now.
  function showPage(id, { keepSelection = false } = {}) {
    screen?.destroy?.();
    screen?.remove();
    // A page built fresh carries no picks unless the action that rebuilt it says
    // so: what was picked belonged to the page as it stood, and after a change the
    // lines have moved. An action that keeps its thing in hand - a line moved up,
    // a comment moved in - asks for the picks to stay (his note of 1 Jan).
    if (!keepSelection) ctx.pageSelection?.clear();
    const next = createPageScreen(ctx, id, {
      // A row in Inside or Links is the next page of the walk, not a new one.
      onOpen: (nextId) => { trail.push(nextId); showPage(nextId); steps.push(); },
      onRefresh: (options) => showPage(id, options),
      // Home is the way out of a page from anywhere in it: straight to the
      // picture, whatever walk brought him here.
      onHome: () => close(),
    });
    if (!next) { screen = null; return false; }
    next.dataset.page = id;
    screen = next;
    ctx.view.elements.stage.append(screen);
    return true;
  }

  // A page opened from the picture: the walk starts here. Its own entry in the
  // history is the step Back takes, so the picture's steps stay behind it and a
  // press of Back does not land twice on the same place.
  function openPage(id) {
    if (!ctx.state.pages.some((page) => page.id === id && !page.deleted)) return;
    // The When panel stands over the editor; it cannot outlive the page it
    // writes into.
    ctx.closeWhen();
    closeSheet();
    trail = [id];
    showPage(id);
    steps.push();
  }

  // One step of the browser's own Back, taken where he stands: a question
  // standing over the page answers first (the insert menu, the When panel), then
  // the sheet, then one page of the walk. False means nothing stood here and the
  // step belongs to the picture behind.
  function stepBack() {
    if (screen?.takeStep?.()) { steps.restore(); return true; }
    if (ctx.whenOpen?.()) { ctx.closeWhen(); steps.restore(); return true; }
    if (sheet) { closeSheet({ fromHistory: true }); return true; }
    if (trail.length > 1) {
      trail.pop();
      showPage(trail[trail.length - 1]);
      steps.consumed();
      return true;
    }
    if (screen) { close({ fromHistory: true }); return true; }
    return false;
  }

  // One sheet, one shape: a card whose rows scroll and whose buttons sit on its
  // own edge. Both editors are the same card, so they are built here once.
  function openSheet({
    label, kicker, title = '', fields, onSave, endFoot = false,
  }) {
    recordStep();
    // A sheet standing on another keeps the one entry the two of them share.
    const replaced = Boolean(sheet);
    closeSheet({ drop: false });
    const element = document.createElement('section');
    element.className = 'page-panel page-panel-edit';
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-label', label);
    const head = document.createElement('div');
    head.className = 'page-panel-head';
    const mark = document.createElement('p');
    mark.className = 'page-panel-kicker';
    mark.textContent = kicker;
    head.append(mark);
    // A card with something to say for itself says it: the small line above is
    // what the card is about, the title is what it is (his note of 1 Jan).
    if (title) {
      const heading = document.createElement('p');
      heading.className = 'page-panel-title';
      heading.textContent = title;
      head.append(heading);
    }
    const dropBackdrop = () => {
      sheetBackdrop?.remove();
      sheetBackdrop = null;
    };
    const close = () => {
      ctx.closeWhen();
      element.remove();
      dropBackdrop();
      if (sheet === element) sheet = null;
    };
    const foot = document.createElement('div');
    foot.className = 'page-panel-foot';
    if (endFoot) foot.classList.add('is-end');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'page-panel-close';
    cancel.textContent = COPY.common.cancel;
    cancel.addEventListener('click', close);
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'page-panel-close is-primary';
    save.textContent = COPY.common.save;
    save.addEventListener('click', () => onSave(close));
    foot.append(cancel, save);
    // Note 74: the rows scroll, the buttons do not. The body is the only part
    // that scrolls, so the footer is a row of its own on the card's edge and can
    // never sit over a field the person is looking at.
    const body = document.createElement('div');
    body.className = 'page-panel-body';
    body.append(head, ...fields);
    element.append(body, foot);
    // A tap on anything outside the card puts it away, the way a menu closes
    // (his note of 1 Jan): only Cancel used to close it, and the empty ground
    // around the card is where a finger lands first. Closing this way keeps
    // nothing, the same as Cancel.
    const backdrop = document.createElement('div');
    backdrop.className = 'page-panel-backdrop';
    backdrop.addEventListener('pointerdown', () => close());
    sheet = element;
    sheetBackdrop = backdrop;
    ctx.view.elements.stage.append(backdrop, element);
    if (!replaced) steps.push();
    return { sheet: element, close, body };
  }

  // A sheet put away: by its own Cancel or Save, which takes its entry off the
  // history too, or by a step of the browser's Back, which has already walked it.
  function closeSheet({ fromHistory = false, drop = true } = {}) {
    if (!sheet) return;
    sheet.remove();
    sheetBackdrop?.remove();
    sheetBackdrop = null;
    sheet = null;
    if (fromHistory) steps.consumed();
    else if (drop) steps.drop(1);
  }

  // Both of them, the sheet first: a step back from anything is the picture.
  // Whatever was standing comes down in one move, so the entries they held come
  // off in one move too.
  function close({ fromHistory = false } = {}) {
    ctx.closeWhen();
    sheet?.remove();
    sheetBackdrop?.remove();
    sheetBackdrop = null;
    sheet = null;
    screen?.destroy?.();
    screen?.remove();
    screen = null;
    trail = [];
    if (fromHistory) steps.consumed();
    steps.dropAll();
  }

  // The page standing over the picture, rebuilt from the page as it is now: a
  // save in the sheet above it shows on the page it was editing.
  function refreshPage(id, options) {
    if (screen?.dataset.page === id) showPage(id, options);
  }

  // A row of a sheet: a field that holds a control is a label, so a tap on its
  // name reaches the control; a field that holds buttons is a plain box, because
  // a label around buttons would press the first one.
  function sheetField(label, control, { label: asLabel = true } = {}) {
    const wrap = document.createElement(asLabel ? 'label' : 'div');
    wrap.className = 'page-panel-field';
    const key = document.createElement('span');
    key.className = 'page-panel-key';
    key.textContent = label;
    wrap.append(key, control);
    return wrap;
  }

  // A finger that opens a sheet is not asking for the keyboard before it has
  // touched a field.
  function focusName(input) {
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches) {
      input.focus({ preventScroll: true });
    }
  }

  return {
    openPage, openSheet, sheetField, focusName, close, refreshPage, stepBack,
    // Which page the screen is showing, so a write made from one page's row can
    // rebuild the page that is actually on screen.
    shownPage: () => screen?.dataset.page ?? null,
    // A popstate answering our own history.go is not a press of Back.
    oweBack: () => steps.oweBack(),
    // Whatever is standing, the sheet first.
    get panel() { return sheet ?? screen; },
  };
}
