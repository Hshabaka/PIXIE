// PIXIE ui/graph/view-mount: the two moves that put the picture on the stage -
// the mount that builds it from the pages and the render that keeps it. A change
// of pages, of parents or of the Home of the view makes a new picture; anything
// else that changes only what a dot wears is put on the dots already there. Both
// take the same state object the view keeps, so what the picture remembers stays
// in one place.
export function createViewMount({
  state, stage, motionOff, TICK_MS, TARGET_TICK_MS,
  homeNet, ring, bar, cards, prompt, quickAdd, filterBar,
  dismiss, tick, kindOfId, kindOf, pageOf, edgeKey, markMap,
  mountGraph, readColors, buildGraph, normalizeFilters, COPY, tagLabel,
  runAction, syncFilters,
  onReparent, onReparentMany, onReparentRefused,
  onEdit, onEditTag, onFilterTag, onClearOnly, setRoot, recordStep,
}) {
  function remount() {
    state.controller?.destroy();
    state.controller = null;
    const fresh = state.canvas.cloneNode(false);
    state.canvas.replaceWith(fresh);
    state.canvas = fresh;
    state.canvas.after(homeNet.element);
    const key = edgeKey(state.graph);
    if (!state.graph.nodes.length) {
      state.mountedKey = '';
      return;
    }
    state.controller = mountGraph(state.canvas, {
      nodes: state.graph.nodes, edges: state.graph.edges, colors: state.colors, filters: state.filters, root: state.root,
      reducedMotion: motionOff,
      // Losing the selection closes a card, but a change of Home must not: a
      // move in flight is carried across the picture by exactly that.
      // The picture says when it has painted, so the mark over it stands where
      // the Home dot is drawn on this frame and not on the last one.
      onPaint: () => { homeNet.sync(); ring.follow(); },
      onSelect: (id) => { if (!id && !state.moveSet) dismiss(); },
      onEmptyTap: () => dismiss(),
      onReparent: (plan) => onReparent(plan),
      // A picked group let go on a page: one edit for every page in it, and the
      // way back is a tap for a few seconds, the same as a single move.
      onReparentMany: ({ ids, parentId }) => {
        const before = ids
          .map((id) => pageOf(state.pages, id))
          .filter(Boolean)
          .map((page) => ({ ...page }));
        onReparentMany({ ids, parentId });
        // The picture is rebuilt around the new parents, so the group's own
        // broken rings are put back on the dots of the new canvas: what he
        // picked is still picked.
        bar.sync();
        cards.movedManyCard(before, parentId);
      },
      // A drop on a dot that cannot take the group says why, instead of looking
      // like a gesture that missed.
      onReparentRefused: (info) => onReparentRefused(info),
      // A page coming under the hand is where the pages would land: the hand
      // feels it arrive, so letting go at that moment is a decision and not a
      // guess.
      onDropTarget: () => tick(TARGET_TICK_MS),
      // One tap isolates: the pages on a page's own line, or every page that
      // carries a tag. Home is the anchor, so a tap there brings the whole
      // picture back.
      onTap: (id) => {
        // A tag is never a destination, so a tap on one leaves a move in flight
        // alone instead of isolating the tag under it. Every page tap opens that
        // page, so the move can be carried anywhere in the tree.
        if (state.moveSet && kindOfId(id) === 'tag') return;
        // A ring is open: a tap on another dot picks it too, and from two dots on
        // the actions stand in the bar for the whole group. A single dot's
        // actions stay around the dot itself.
        if (ring.target) {
          if (id && id !== ring.target) {
            state.picked.add(id);
            // The second dot is a pick like any other, so the hand answers it
            // like any other (his note of 31 Dec: the group bar came up silent).
            tick();
            ring.close();
            if (state.picked.size >= 2) bar.show();
            return;
          }
          if (!id) { ring.close(); state.picked = new Set(); bar.sync(); return; }
        }
        // While the group bar is up, a tap on another dot adds it or takes it out
        // again instead of opening a new Home.
        if (!bar.element.hidden) {
          if (id) { bar.togglePick(id); return; }
          bar.close();
          prompt.hide();
          return;
        }
        // Any other tap puts the ring and the group away first, and then does
        // what a tap has always done.
        ring.close();
        bar.close();
        if (performance.now() - state.rootChangedAt < 300) return;
        const kind = kindOf(state.graph.nodes, id);
        // A tap on a page makes it the Home of the view: it stands at the foot,
        // its family spreads above it, and nothing outside it is shown. A tap on
        // a tag still isolates that tag, and a tap on Home brings everything
        // back.
        if (kind === 'home') {
          // Standing on the whole picture, the Home mark is the way in to a
          // quick note: the line opens over the blurred picture. Anywhere else
          // it is still the way back to the whole picture.
          if (state.root === null && !state.filters.only) { quickAdd.open(); return; }
          recordStep();
          setRoot(null, { push: false });
          onClearOnly({ step: false });
          return;
        }
        // A tag is not a place: a tap on one asks the whole picture for the
        // pages that carry it, in one shape (note 59).
        if (kind === 'tag') { onFilterTag(id); return; }
        // A tap on the page that is already the Home of the view is not a
        // request to arrange it again: it changes nothing at all.
        if (kind === 'page') { setRoot(id); return; }
        state.controller?.highlight(id, 'isolate');
      },
      // Two taps on the empty canvas put the whole picture back: no Home of the
      // view, nothing isolated, and the zoom it opens at.
      onReset: () => {
        ring.close();
        prompt.hide();
        recordStep();
        setRoot(null, { push: false });
        onClearOnly({ step: false });
        state.controller?.resetView();
      },
      // The keyboard's Enter opens the page, the same page a drop on the bar
      // opens.
      onCard: (id) => onEdit(id),
      // Held, a dot wears its own four actions in a ring around itself. The bar
      // at the top is left as it is: the filters and the search never move.
      onHold: ({ id }) => {
        ring.open(id);
      },
      // While a dot is in the hand the bar lights up, and letting go over it
      // opens that dot's page.
      onDragMove: ({ point, nearRow }) => {
        // The bar answers a carried dot in one of two ways, and which one it is
        // is decided by what the bar is showing.
        //
        // With a group picked, the bar is the group's own face: each button
        // lights as the hand reaches it, the bar opens up and the hand ticks
        // (note 73, his note of 31 Dec).
        //
        // With nothing picked the bar is the filters, and a single dot over it
        // can only mean one thing - open that dot's page - so the whole bar
        // becomes that one word and nothing on it lights, hovers or grows (his
        // note of 31 Dec, second voice note). The filters are not answers a
        // dot can be dropped on.
        const editBar = !bar.element.hidden;
        const over = bar.overBar(point);
        filterBar.classList.toggle('is-live', over && editBar);
        // The icon under the hand is the one the drop would land on: it lights
        // for that moment, and the hand feels it arrive (note 73).
        bar.lightTarget(over && editBar ? bar.buttonAt(point) : null);
        // A dot carried up to the tag row is a dot about to be dropped on the
        // bar, so the bar opens up: bigger buttons to aim at for that moment,
        // and its own size again the moment the dot is out of the hand.
        filterBar.classList.toggle('is-drop', Boolean(nearRow) && editBar);
        filterBar.classList.toggle('is-open', over && !editBar);
      },
      // The drag is over, however it ended: the bar is the size it always is.
      onDragEnd: () => {
        filterBar.classList.remove('is-live');
        filterBar.classList.remove('is-drop');
        filterBar.classList.remove('is-open');
        bar.lightTarget(null);
      },
      onDrop: ({ id, point, group }) => {
        // The glow belongs to the drag, never to the drop: letting go puts it
        // out whatever the dot lands on.
        filterBar.classList.remove('is-live');
        filterBar.classList.remove('is-drop');
        filterBar.classList.remove('is-open');
        bar.lightTarget(null);
        if (!bar.overBar(point)) return false;
        // A group let go on the bar does what the button under the hand offers,
        // for every page in it: the light and the tick have been promising that
        // since the dots left the picture.
        if (group) {
          const action = bar.buttonAt(point)?.dataset.barAction;
          if (action === 'tag' || action === 'move' || action === 'delete') runAction(action);
          return true;
        }
        // Dropped on the bar, a single dot opens its page: the bar is the short
        // way to the page a drop is asking for, and it is the only thing a drop
        // on it does.
        onEdit(id);
        return true;
      },
    });
    // The picture is rebuilt around a change of parents, so what he picked is put
    // back on the new dots: a group he gathered is still his group after the move
    // it just made.
    if (state.picked.size >= 2) state.controller.setPicked([...state.picked]);
    state.mountedKey = key;
  }

  function render(next) {
    state.pages = next?.pages ?? [];
    state.tags = next?.tags ?? [];
    // A filtered picture is the whole graph seen one way, so it stands at Home:
    // the view does not keep a page as its foot when the pages it shows are not
    // that page's family any more.
    if (next?.resetRoot) state.root = null;
    if (next?.filters) state.filters = normalizeFilters(next.filters);
    state.graph = buildGraph(state.pages, state.tags, {
      home: COPY.common.home,
      untitled: COPY.common.untitled,
      tagLabel,
    });
    state.colors = state.colors ?? readColors();
    // A move changes which lines exist without changing the pages, so the key
    // carries the edges too: a new parent has to reach the picture.
    const key = edgeKey(state.graph);
    if (!state.controller || key !== state.mountedKey) remount();
    // A date, a reminder or a repeat is not a line and not a name: it changes
    // only the small marks a dot wears, so the picture keeps its framing and
    // its places and the marks are put on the dots it already has.
    else state.controller.setMarks(markMap(state.graph));
    syncFilters();
    state.controller?.refresh();
  }
  return { remount, render };
}
