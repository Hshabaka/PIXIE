// PIXIE ui/graph/graph-gesture: press, hold, drag, carry, drop
// The pointer's whole gesture: a press, a hold, a drag, a carry, a drop, a
// pinch, a wheel, a pan and a flick. It is the state machine of the picture's
// hand, and it only ever asks the picture to move - it never draws it.
import { attachPointer } from './graph-input.mjs';
import {
  HOLD_MS, PAN_SLOP, isTapDistance, pressIntent, travelled,
} from '../../features/graph/graph-press.mjs';
import { SAMPLE_LIMIT, coasting, flickVelocity } from '../../features/graph/graph-motion.mjs';
import { clampPoint } from '../../features/graph/graph-bounds.mjs';

// How far a finger must have travelled for a release to keep momentum.
const FLICK_MIN = 44;
// The dot chases the finger with this time constant: it springs after the
// pointer instead of teleporting, so the picture is dragged, not snapped.
export const DRAG_TAU = 68;
// How warm the picture is kept while a dot is in the hand: warm enough that the
// dots it is joined to keep answering, low enough that it breathes.
const DRAG_WARM = 0.45;

export function attachGesture({
  canvas, state, getView, positions, carry, loop, paint, zoomTo, tap, tapEmpty,
  rect, held, hangsFrom, getMomentum, setTouched, setView, reducedMotion, closeOn,
  onHold, onDragMove, onDragEnd, onDrop, onDropTarget,
  onReparent, onReparentMany, onReparentRefused,
}) {
  // The timer of the hold: a press that stays still long enough asks the dot for
  // its ring.
  let holdTimer = 0;
  const detachPointer = attachPointer(canvas, {
    // A pinch and a wheel are the same thing asked two ways: the picture grows
    // or shrinks around the point under the fingers.
    onPinch: ({ factor, centre }) => zoomTo(getView().k * factor, centre, true),
    onZoom: ({ factor, point }) => zoomTo((state.zoom?.k ?? getView().k) * factor, point),
    at: (event) => {
      const box = rect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    },
    hit: carry.hit,
    onDown: ({ point, id }) => {
      state.press = {
        id, kind: carry.kind(id), from: point, last: point, at: performance.now(),
        moved: false, held: false, panning: false, grab: id ? carry.grab(id, point) : null,
        samples: [{ ...point, t: performance.now() }],
      };
      state.dragNode = null;
      state.dragGroup = null;
      state.dragTree = null;
      if (holdTimer) clearTimeout(holdTimer);
      // The dot answers the finger the moment it is touched, before anything is
      // asked of it: a press with no answer until the release reads as lag.
      if (id) paint();
      if (!id) return;
      // Held without moving, a dot asks the page for its actions: they stand in a
      // ring around the dot itself, so the action is next to the thing it acts
      // on and the bar at the top is left alone. A real press never reaches here
      // after it has started travelling.
      holdTimer = setTimeout(() => {
        const press = state.press;
        if (!press || press.moved || press.id !== id) return;
        press.held = true;
        onHold({ id, kind: press.kind });
      }, HOLD_MS);
    },
    onMove: ({ point }) => {
      const press = state.press;
      if (!press) return;
      press.samples.push({ ...point, t: performance.now() });
      if (press.samples.length > SAMPLE_LIMIT) press.samples.shift();
      const distance = travelled(press.from, point);
      if (!press.moved && !isTapDistance(distance)) {
        press.moved = true;
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }
      }
      if (!press.moved) return;
      if (press.id) {
        // Only a page is lifted off the picture. The tag row above and Home at
        // the foot are its two fixed ends: a press on either is a press, not a
        // drag, and nothing on the card can move them.
        if (press.kind !== 'page') return;
        // A dot in the hand follows the finger: it is held there and its lines
        // stretch after it, and nothing else in the picture is moved for it - a
        // drag is his arrangement, not a tug on the whole page. Move and Isolate
        // live in the long-press ring.
        const spot = positions.get(press.id);
        if (spot && press.grab) {
          // A picked group is carried as one piece: the first move of the drag
          // gathers the other picked pages into a pile around the dot in the
          // hand, and from there the whole pile travels with the finger.
          if (!state.dragGroup) {
            const ids = carry.groupOf(press.id);
            if (ids) {
              const offsets = carry.pileOffsets(ids, press.id);
              // How far the pile reaches from the dot in the hand, measured once:
              // the offsets do not change for as long as the drag lasts.
              const reach = Math.max(0, ...[...offsets.values()]
                .map((off) => Math.hypot(off.dx, off.dy)));
              state.dragGroup = {
                ids, held: press.id, offsets, reach, targets: new Map(),
              };
              // The pile is held by the picture, not eased back to the circles it
              // came from: a group in the air stays a group until it is let go.
              state.dragTree = ids;
            }
          }
          const group = state.dragGroup;
          const carried = group ? new Set(group.ids) : null;
          // How far the pile reaches from the dot in the hand: the card keeps
          // that much room free, so the whole group stays on the picture.
          const pileRoom = group ? group.reach : 0;
          const world = carry.here(point);
          // A dot can be put down anywhere on the card and nowhere off it: his
          // space is the whole card, not the box the picture happens to fill, so
          // the drag is held by the card and not by the pen. The name is kept
          // inside too - a dot on the edge with half its name cut off reads as a
          // fault, not as an edge.
          const target = clampPoint(
            { x: world.x + press.grab.dx, y: world.y + press.grab.dy },
            pileRoom ? carry.shrinkBox(carry.dragBox(press.id), pileRoom) : carry.dragBox(press.id),
          );
          // Only the dot in the hand moves on its own: its children stay where
          // they are, on their own places, so a drag pulls one dot out of the
          // picture rather than carrying a whole family across it.
          state.dragNode = { id: press.id, target };
          onDragMove({
            id: press.id,
            point,
            group: Boolean(group),
            // A group carried up to the bar opens it exactly as a single dot
            // does: the bar is where a group is deleted, so it has to answer.
            nearRow: point.y <= (carry.tagRowBounds()?.top ?? -Infinity) + 6,
          });
          // What the dot - or the group - is over, if it can become its child: a
          // page says so before he lets go, so the drop is never a guess. A tag
          // is not a parent, and no page can be dropped on itself, on another
          // page of its own group, or on anything it carries.
          const over = carry.hitUnder(point, press.id);
          let candidate = null;
          if (over && !(carried && carried.has(over))) {
            const overKind = carry.kind(over);
            if (overKind === 'home') candidate = over;
            else if (overKind === 'page') {
              const movers = carried ? [...carried] : [press.id];
              if (!movers.some((id) => hangsFrom(id).has(over))) candidate = over;
            }
          }
          // A page coming under the hand is the one thing a drop needs to know:
          // the page says it by growing, and the hand says it with a tick.
          if (candidate && candidate !== state.dropTarget) onDropTarget({ id: candidate });
          state.dropTarget = candidate;
          // A dot in the hand keeps the picture warm, at a level it can settle
          // from: the dots it is joined to follow the drag, and the picture is
          // still again the moment he lets go.
          state.alpha = Math.max(state.alpha, DRAG_WARM);
          setTouched(true);
          // The dot closes on the finger with every move it hears, not only
          // once a frame: a slow frame clock must never leave it behind.
          const now = performance.now();
          const since = now - press.at;
          closeOn(spot, target, since, DRAG_TAU, reducedMotion());
          // The rest of the pile closes on its own place around it with the same
          // spring, so a group gathers instead of snapping into a cluster.
          if (group) {
            for (const [id, offset] of group.offsets) {
              const mate = positions.get(id);
              if (!mate) continue;
              // The pile keeps its shape: the room it needs is already held
              // free around the dot in the hand.
              const place = { x: target.x + offset.dx, y: target.y + offset.dy };
              group.targets.set(id, place);
              closeOn(mate, place, since, DRAG_TAU, reducedMotion());
            }
          }
          press.at = now;
          loop.wake();
          paint();
        }
        return;
      }
      // Empty canvas: the picture follows the finger, and nothing else moves -
      // but only once the drag is a real one. A touch that rolls a few pixels
      // while it taps must leave the picture exactly where it is; the slop is
      // crossed silently and the pan starts from there, so nothing jumps.
      if (!press.panning) {
        if (travelled(press.from, point) <= PAN_SLOP) { press.last = point; return; }
        press.panning = true;
        press.last = point;
        setTouched(true);
        return;
      }
      // It follows only as far as the card allows.
      setView(held({ ...getView(), x: getView().x + (point.x - press.last.x), y: getView().y + (point.y - press.last.y) }));
      getMomentum().x = point.x - press.last.x;
      getMomentum().y = point.y - press.last.y;
      setTouched(true);
      press.last = point;
      paint();
    },
    onUp: ({ point, cancelled }) => {
      const press = state.press;
      state.press = null;
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }
      if (!press) return;
      // Whatever ended the drag - a drop, a cancelled gesture, a plain release -
      // the bar goes back to its own size the moment the dot is out of the hand.
      onDragEnd();
      const movedDot = state.dragNode;
      const group = state.dragGroup;
      state.dragNode = null;
      state.dragGroup = null;
      state.dragTree = null;
      // A dot held for its actions and then carried is a drag like any other: it
      // goes where it is let go, and the bar it was over stops glowing. Only a
      // press that never travelled ends here.
      // The ring the hold opened is the view's to close, and it keeps the dot lit
      // while it stands: only the ring's own close puts the light out.
      if (press.held && !movedDot) { paint(); loop.wake(); return; }
      if (cancelled) { paint(); loop.wake(); return; }
      // A dot put down somewhere stays there and the picture settles around it.
      // A flick keeps a little momentum, the way a page flicked across a desk
      // slides to a stop. Moving a dot is a way of looking at the picture,
      // never a page edit.
      if (movedDot) {
        const droppedOn = state.dropTarget;
        state.dropTarget = null;
        // Dropped on the bar at the top, the dot is not being placed: the bar
        // is what a held dot offers, so letting go over it opens that dot the
        // way the old double tap did. A group is never dropped on the bar: the
        // bar is where a group is edited, and opening one page out of many is a
        // different thing from what he asked for.
        if (onDrop({ id: movedDot.id, point, group: Boolean(group) })) { paint(); return; }
        // A group let go on a page puts every page in it under that page.
        if (group && droppedOn) {
          onReparentMany({ ids: group.ids, parentId: carry.kind(droppedOn) === 'home' ? null : droppedOn });
          loop.wake();
          paint();
          return;
        }
        // Let go over a dot that cannot take the group, the drop says why: a
        // gesture that only springs back reads as a miss, not as a refusal.
        if (group) {
          const over = carry.hitUnder(point, movedDot.id);
          // Let go on a dot that is itself in the group, nothing was asked for: a
          // page cannot become a child of the group it is in.
          if (over && group.ids.includes(over)) {
            onReparentRefused({ ids: group.ids, reason: 'member' });
          } else if (over && carry.kind(over) === 'page' && group.ids.some((id) => hangsFrom(id).has(over))) {
            onReparentRefused({ ids: group.ids, reason: 'descendant' });
          }
        }
        // Only a page has a parent to change: Home is the anchor and a tag is
        // not a page, so putting either of them down only moves it.
        if (droppedOn && carry.kind(movedDot.id) === 'page') {
          // Dropped on another page it becomes its child; dropped on Home it
          // goes back to the top level. This is a real change to the tree, so
          // the picture is rebuilt around it rather than eased.
          onReparent({ id: movedDot.id, parentId: carry.kind(droppedOn) === 'home' ? null : droppedOn });
          loop.wake();
          paint();
          return;
        }
        // Let go, a dot returns to the place the layout gives it: the picture is
        // a set of circles, not a pile of dots he arranges by hand. The warmth is
        // set high enough for the return to be seen as motion, not a snap.
        state.alpha = Math.max(state.alpha, 0.9);
        loop.wake();
        paint();
        return;
      }
      // Only a real drag keeps momentum: a short roll that happened to pass the
      // pan slop stops where the finger stopped, instead of coasting away.
      if (travelled(press.from, point) >= FLICK_MIN) {
        const flick = flickVelocity(press.samples);
        getMomentum().x = coasting(flick) ? flick.x : 0;
        getMomentum().y = coasting(flick) ? flick.y : 0;
        if (getMomentum().x || getMomentum().y) loop.wake();
      }
      const intent = pressIntent({
        onNode: Boolean(press.id),
        distance: travelled(press.from, point),
        elapsed: performance.now() - press.at,
      });
      if (intent === 'tap') {
        tap(press.id);
        return;
      }
      if (intent === 'pan') { paint(); return; }
      tapEmpty();
    },
  });
  return detachPointer;
}
