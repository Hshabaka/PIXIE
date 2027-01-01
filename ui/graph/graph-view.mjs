// PIXIE ui/graph/graph-view: the graph page - the picture filling the frame,
// the page a tap opens and the ring of actions a long press puts around the dot
// itself. The four line filters stand in a thin bar across the top of the frame,
// with search beside them, and that bar never changes: what a dot offers stands
// around the dot. A tap on a dot makes that dot the Home of the view: the
// picture shows it at the foot with its own family above it, and tapping that
// Home dot again brings the whole graph back. It mounts into a container the
// shell owns and never touches anything outside it. A new picture (different
// pages) remounts the canvas; the same picture keeps its motion.
import { buildGraph, HOME_ID } from '../../features/graph/graph-edges.mjs';
import { defaultFilters, normalizeFilters, toggleFilter } from '../../features/graph/graph-filters.mjs';
import { readColors } from './graph-colors.mjs';
import { createFilterBar } from './filter-bar.mjs';
import { createPromptDock } from './prompt-dock.mjs';
import { mountGraph } from './graph-canvas.mjs';
import { createViewTools } from './view-tools.mjs';
import { pageOf, edgeKey, markMap, parentOfRoot } from './view-facts.mjs';
import { createFilterPanel } from '../app/filter-panel.mjs';
import { createAddButton } from './graph-add.mjs';
import { createRing } from './graph-ring.mjs';
import { createBarGroup } from './graph-bar.mjs';
import { createCards } from './graph-cards.mjs';
import { createHomeNetwork } from './home-network.mjs';
import { createViewMount } from './view-mount.mjs';
import { COPY, tagLabel } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { kindOf } from './graph-hit.mjs';

export function mountGraphView(container, {
  onDelete = () => {}, onMove = () => {}, onEdit = () => {},
  // A page that is a place rather than a note: the cards ask before they offer
  // it a move or a delete (Daily, in the preview).
  isFixed = () => false,
  onEditTag = () => {},
  onFilterTag = () => {}, onFilterReminder = () => {}, onClearOnly = () => {},
  // The filter panel's own way in and out: what the tags and pages are, which
  // filter is standing, and where a change goes.
  getTags = () => [], getPages = () => [], getFilter = () => ({}), onFilterChange = () => {},
  onReparent = () => {}, onAdd = () => {}, onQuickAdd = () => {},
  onReparentMany = () => {}, onReparentRefused = () => {},
  onTagMany = () => {}, onDeleteMany = () => {}, onMoveMany = () => {},
  onDeleteTag = () => {}, onRestoreTag = () => {},
  // Every change the reader makes is one step: the app above keeps the stack and
  // the browser's own Back asks it for the step before this one (his note of
  // 30 Dec: Back goes back a step, not to Home).
  onStep = () => {}, onBack = null,
  reducedMotion = null,
} = {}) {
  container.replaceChildren();
  container.classList.add('graph-view');

  const stage = document.createElement('div');
  stage.className = 'graph-stage';
  // Everything the mounted picture keeps, in one object: the canvas it draws on,
  // the controller that draws it, the colours it paints with and the steps it
  // remembers. Modules that take a piece of the work take this, not a dozen
  // separate bindings.
  const state = {
    canvas: document.createElement('canvas'),
    picked: new Set(),
    filters: defaultFilters(),
    graph: { nodes: [], edges: [] },
    pages: [],
    tags: [],
    controller: null,
    mountedKey: '',
    colors: null,
    moveSet: null,
    root: null,
    rootChangedAt: 0,
    observer: null,
  };
  state.canvas.className = 'graph-surface';
  state.canvas.tabIndex = 0;
  state.canvas.setAttribute('role', 'application');
  state.canvas.setAttribute('aria-label', COPY.graph.canvas.label);
  const live = document.createElement('p');
  live.className = 'graph-live';
  live.setAttribute('aria-live', 'polite');
  const dock = createPromptDock({
    stage,
    getTagRowBounds: () => state.controller?.tagRowBounds?.(),
  });
  const promptHost = dock.host;
  const prompt = dock.prompt;
  const clampPrompt = dock.clamp;
  // The line filters, as a thin bar across the top: one tap on an icon turns
  // that kind of line on or off, and an off filter is faded.
  const { filterBar, filterButtons } = createFilterBar({
    onBloomEnd: (event) => {
      if (event.animationName === 'graph-bar-bloom') event.currentTarget.classList.remove('is-bloom');
    },
  });
  // A held dot wears its own actions: small round buttons around the dot itself,
  // one to each side, each only as big as its icon. The bar at the top keeps the
  // line filters and the search - until two or more dots are picked, when the
  // same bar carries the actions of the whole selection.
  const ring = createRing({
    stage,
    getController: () => state.controller,
    kindOfId,
    onAction: (name) => runAction(name),
    onPicked: (id) => { state.picked = new Set([id]); bar.sync(); },
    closeActions: () => bar.close(),
  });
  // The bar's other face, made and kept by its own module.
  const bar = createBarGroup({
    filterBar,
    filterButtons,
    getPicked: () => state.picked,
    setPicked: (next) => { state.picked = next; },
    getController: () => state.controller,
    getCanvas: () => state.canvas,
    kindOfId,
    onAction: (name) => runAction(name),
    tick: (length) => tick(length),
    setMoveSet: (next) => { state.moveSet = next; },
  });
  // Search stands at the right end of the bar and never leaves it.
  const barSep = document.createElement('span');
  barSep.className = 'graph-bar-sep';
  barSep.setAttribute('aria-hidden', 'true');
  const searchButton = document.createElement('button');
  searchButton.type = 'button';
  searchButton.className = 'graph-filter graph-search-open';
  searchButton.setAttribute('aria-label', COPY.graph.filters.search);
  searchButton.setAttribute('aria-expanded', 'false');
  searchButton.append(createIcon('search'));
  // A reminder is a thing the picture can be asked for, like a tag: the bell
  // stands in the bar with the line filters and asks for the pages that carry
  // one (note 59).
  const remindButton = document.createElement('button');
  remindButton.type = 'button';
  remindButton.className = 'graph-filter graph-remind';
  remindButton.setAttribute('aria-label', COPY.graph.filters.reminder);
  remindButton.append(createIcon('reminder'));
  remindButton.addEventListener('click', () => onFilterReminder());
  // The filter stands beside the search, after the divider (his note of 1 Jan):
  // one tap opens the panel of drop lists that ask the whole picture a question.
  const filterButton = document.createElement('button');
  filterButton.type = 'button';
  filterButton.className = 'graph-filter graph-filter-open';
  filterButton.setAttribute('aria-label', COPY.shell.filter.panel.label);
  filterButton.setAttribute('aria-expanded', 'false');
  filterButton.append(createIcon('filter'));
  filterBar.append(remindButton, barSep, filterButton, searchButton);
  const filterPanel = createFilterPanel({
    getTags, getPages, getFilter, onChange: (next) => onFilterChange(next),
  });
  stage.append(filterPanel.element);
  const setPanelOpen = (open) => {
    filterButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    filterButton.classList.toggle('is-on', open);
    if (open) filterPanel.open(); else filterPanel.close();
  };
  filterButton.addEventListener('click', () => setPanelOpen(filterPanel.element.hidden));
  // A press anywhere else in the picture puts the panel away, as the sheet does.
  stage.addEventListener('pointerdown', (event) => {
    if (filterPanel.element.hidden) return;
    if (filterPanel.element.contains(event.target) || filterButton.contains(event.target)) return;
    setPanelOpen(false);
  });
  // A single dot carried up to the bar in filter mode: the bar is the filters,
  // and a dot over it can only mean one thing, so the bar stops saying which
  // line is on and says that instead. In the group's face the word stays out of
  // the way and the buttons speak for themselves.
  const barOpen = document.createElement('span');
  barOpen.className = 'graph-filters-open';
  barOpen.textContent = COPY.graph.bar.open;
  barOpen.setAttribute('aria-hidden', 'true');
  filterBar.append(barOpen);
  // The panel the button opens, made and kept by its own module: this view only
  // says what the pages are and what a jump means.
  const { search, quickAdd } = createViewTools({
    getPages: () => state.pages,
    getGraph: () => state.graph,
    onStep: () => recordStep(),
    onJump: (id) => jumpTo(id),
    onSearchOpenChange: (on) => {
      searchButton.setAttribute('aria-expanded', String(on));
      searchButton.classList.toggle('is-on', on);
    },
    onQuickAdd: (text) => onQuickAdd(text),
    onQuickAddOpenChange: (on) => { stage.classList.toggle('is-quick-add', on); },
  });
  // What a dot is, read from the picture itself: a page, a tag or Home.
  function kindOfId(id) { return kindOf(state.graph.nodes, id) ?? 'page'; }
  // The one dot the ring stands around, and the group the bar acts on. A ring
  // starts a group of one; a second dot picked turns the bar into the actions of
  // the group, and the ring goes away.
  // A picked dot is something his hand did, and the phone answers it the way
  // the picture did before: one short tick, on a card narrow enough to be a
  // phone. Browsers without a vibration motor simply say nothing.
  //
  // Note 73: eight milliseconds is under what a phone's motor can put out - on
  // his Samsung nothing was felt at all - so the tick is long enough to reach
  // the hand and still short enough to read as a tick and not a buzz.
  const TICK_MS = 22;
  // A page coming under the hand is a longer, softer tick than a pick: the two
  // moments are told apart in the hand before they are seen.
  const TARGET_TICK_MS = 34;
  // The hand answers on a phone and on a tablet alike: a wide card is still a
  // finger on glass, so there is no width to pass any more (his note of 31 Dec).
  function tick(length = TICK_MS) {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
    try {
      return navigator.vibrate(length) !== false;
    } catch {
      return false;
    }
  }

  // What the ring's buttons and the bar's buttons do, for the one dot the ring
  // stands around or for the group the bar is acting on.
  function runAction(name) {
    const ids = [...state.picked];
    if (!ids.length) return;
    const kind = kindOfId(ids[0]);
    // A tag is edited in place: its name and its colour are its own fields and
    // nothing else holds them. A page has no Edit here any more - it is edited
    // inside itself, so the ring offers it only Tag, Move and Delete.
    if (name === 'edit') {
      ring.close();
      if (ids.length !== 1) return;
      if (kind === 'tag') onEditTag(ids[0]);
      return;
    }
    if (name === 'tag') {
      ring.close();
      bar.close();
      cards.askTag(ids);
      return;
    }
    if (name === 'move') {
      cards.startMove(ids);
      return;
    }
    if (name === 'delete') {
      ring.close();
      if (ids.length === 1 && kind === 'tag') { bar.close(); cards.askDeleteTag(ids[0]); return; }
      if (ids.length === 1) { bar.close(); cards.askDelete(ids[0]); return; }
      cards.askDeleteMany(ids);
    }
  }

  // A new dot, from the corner of the picture: the one control that is not about
  // the dots already there.
  const add = createAddButton({
    getRingTarget: () => ring.target,
    getRoot: () => state.root,
    kindOfId,
    onAdd: (info) => onAdd(info),
  });
  stage.append(state.canvas, live, promptHost, filterBar, add.button, search.panel, quickAdd.element, ring.element, add.menu);
  container.append(stage);
  // Home's mark is Ultima's animated network, drawn in the page over the Home
  // dot: the canvas keeps the lines that arrive there and leaves the place
  // itself empty, so the mark stands on the spot every line ends at. It is put
  // beside the canvas, and put there again whenever the picture remounts.
  const motionOff = reducedMotion
    ?? (() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const homeNet = createHomeNetwork({
    reducedMotion: motionOff,
    spot: () => state.controller?.screenOf(HOME_ID) ?? null,
  });
  state.canvas.after(homeNet.element);

  // A wheel or a trackpad gesture over the page belongs to the picture, never to
  // the viewer behind it: the shell that shows this page scrolls, and one wheel
  // over the title row used to take the whole header off the top of the screen.
  // The stage's own wheel handler zooms; this one only keeps the gesture here.
  const holdGesture = (event) => event.preventDefault();
  container.addEventListener('wheel', holdGesture, { passive: false });


  // The notification stands in the corner above the tag row, so it may not grow
  // into the row: if it ever has more to say than that space holds, it is held
  // at the row's line and scrolls there instead of covering the tags. A card
  // that fits - every card the graph asks today - is never touched.
  // The one dot a move is carrying, or null. A move is carried across the
  // picture, so what it is moving lives here, not in the card.
  const cards = createCards({
    isFixed,
    getPages: () => state.pages,
    getTags: () => state.tags,
    getColors: () => state.colors,
    getRoot: () => state.root,
    getMoveSet: () => state.moveSet,
    setMoveSet: (next) => { state.moveSet = next; },
    prompt,
    pageOf,
    ring,
    bar,
    onTagMany: (ids, tagId) => onTagMany(ids, tagId),
    onMove: (page) => onMove(page),
    onMoveMany: (ids, parentId) => onMoveMany(ids, parentId),
    onDelete: (id, options) => onDelete(id, options),
    onDeleteMany: (ids) => onDeleteMany(ids),
    onDeleteTag: (id) => onDeleteTag(id),
    onRestoreTag: (tag) => onRestoreTag(tag),
  });

  // A jump takes the picture to the page and marks it. A move in flight ends
  // here: its card names the page the view is on, and the view is no longer
  // there, so it would confirm onto the wrong parent.
  function jumpTo(id) {
    const page = pageOf(state.pages, id);
    search.close();
    if (state.moveSet) { state.moveSet = null; prompt.hide(); }
    ring.close();
    bar.close();
    setRoot(id);
    live.textContent = COPY.graph.canvas.jumped(page?.title ?? COPY.common.page);
  }
  searchButton.addEventListener('click', () => search.toggle());
  for (const item of filterButtons) {
    item.element.addEventListener('click', () => {
      state.filters = toggleFilter(state.filters, item.key);
      syncFilters();
    });
  }
  function syncFilters() {
    for (const item of filterButtons) {
      const on = state.filters[item.key] !== false;
      item.element.classList.toggle('is-off', !on);
      item.element.setAttribute('aria-pressed', String(on));
    }
    state.controller?.setFilters(state.filters);
  }

  // A tap in the empty space puts the picture's questions away: the actions bar
  // and the notification with them. Nothing moves - the camera is the reader's.
  function dismiss() {
    state.moveSet = null;
    ring.close();
    bar.close();
    add.close();
    prompt.hide();
    search.close();
    quickAdd.close();
  }

  // The Home of the view: null means the real Home and the whole graph.
  // One step up is the page the current one hangs from, so the browser's own
  // Back walks the tree a level at a time instead of jumping to Home from
  // wherever the reader stands. At Home there is nothing above, and Back leaves
  // the page as it is.
  // When the view last changed Home. A tap that lands in the moment right
  // after is the second half of a double tap: the dots have just moved under
  // the finger, so it would root whichever dot slid into the old place.
  
  function applyRoot(root, { push = true } = {}) {
    if (root === state.root) return;
    // Where he was, recorded before the picture moves: the step Back returns to.
    if (push) onStep();
    state.root = root;
    state.rootChangedAt = performance.now();
    if (push) window.history.pushState({ pixieRoot: root }, '');
    ring.close();
    state.controller?.setRoot(root);
    // A move in flight keeps its card and renames its destination: the page the
    // view has just opened is where the pages would land.
    if (state.moveSet) cards.moveCard();
  }
  function setRoot(id, options) {
    applyRoot(id ?? null, options);
  }
  // One press of Back for the whole change, even when the change is two things
  // at once (a filter going off and the picture coming back to Home).
  function recordStep() {
    onStep();
    window.history.pushState({ pixieStep: true }, '');
  }
  // The browser's own Back and a phone's swipe back step up the same way.
  const onPopState = () => {
    if (onBack) { onBack(); return; }
    if (state.root === null) return;
    applyRoot(parentOfRoot(state.pages, state.root), { push: false });
  };
  window.addEventListener('popstate', onPopState);

  // The picture's own two moves - mount it from the pages, and render a change
  // onto it - live in view-mount, and take the state they work on.
  const view = createViewMount({
    state, stage, motionOff, TICK_MS, TARGET_TICK_MS,
    homeNet, ring, bar, cards, prompt, quickAdd, filterBar,
    dismiss, tick, kindOfId, kindOf, pageOf, edgeKey, markMap,
    mountGraph, readColors, buildGraph, normalizeFilters, COPY, tagLabel,
    runAction, syncFilters,
    onReparent, onReparentMany, onReparentRefused,
    onEdit, onEditTag, onFilterTag, onClearOnly, setRoot, recordStep,
  });
  const { remount, render } = view;


  function destroy() {
    homeNet.destroy();
    container.removeEventListener('wheel', holdGesture);
    window.removeEventListener('popstate', onPopState);
    state.observer?.disconnect();
    state.observer = null;
    state.controller?.destroy();
    state.controller = null;
    container.replaceChildren();
  }

  return {
    render,
    destroy,
    // The Home of the view, read and set from outside: a filter that stands the
    // picture at Home has to be able to put the reader back where he was.
    get root() { return state.root; },
    setRoot: (id) => applyRoot(id, { push: false }),
    get filters() { return state.filters; },
    get snapshot() { return state.controller?.snapshot() ?? null; },
    closeSearch: () => search.close(),
    // The canvas is replaced whenever the picture is remounted, so it is read
    // through a getter: a captured element would point at a detached node.
    elements: {
      stage,
      get canvas() { return state.canvas; },
    },
  };
}
