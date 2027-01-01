// PIXIE ui/graph/graph-input: the pointer a live graph listens to. It reports
// what happened - pressed on this dot or on empty canvas, moved to here,
// released, pinched to this scale, wheeled by this much - and the canvas
// decides what that means, so the state machine has one owner. A second finger
// turns the press into a pinch and cancels it, so a two-finger gesture can
// never drag a dot by accident. A right-click never opens the browser menu over
// the picture.
import { pinchFactor } from '../../features/graph/graph-zoom.mjs';

const WHEEL_RATE = 0.0015;

export function attachPointer(canvas, {
  at, hit, onDown = () => {}, onMove = () => {}, onUp = () => {},
  onPinch = () => {}, onZoom = () => {},
}) {
  let pressed = false;
  const fingers = new Map();
  let pinch = null;

  const point = (event) => at(event);
  const pair = () => {
    const spots = [...fingers.values()];
    return { a: spots[0], b: spots[1] };
  };

  const down = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    const spot = point(event);
    fingers.set(event.pointerId, spot);
    if (fingers.size === 2) {
      if (pressed) {
        pressed = false;
        onUp({ point: spot, id: null, event, cancelled: true });
      }
      pinch = pair();
      return;
    }
    if (fingers.size > 2) return;
    pressed = true;
    try { canvas.setPointerCapture?.(event.pointerId); } catch { /* a synthetic press has no capture */ }
    onDown({ point: spot, id: hit(spot), event });
  };

  const move = (event) => {
    const spot = point(event);
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, spot);
    if (pinch && fingers.size >= 2) {
      const next = pair();
      onPinch({ factor: pinchFactor(pinch, next), centre: { x: (next.a.x + next.b.x) / 2, y: (next.a.y + next.b.y) / 2 }, event });
      pinch = next;
      return;
    }
    if (!pressed) return;
    onMove({ point: spot, event });
  };

  const up = (event) => {
    fingers.delete(event.pointerId);
    if (pinch) {
      if (fingers.size < 2) pinch = null;
      return;
    }
    if (!pressed) return;
    pressed = false;
    try { canvas.releasePointerCapture?.(event.pointerId); } catch { /* nothing was captured */ }
    const spot = point(event);
    onUp({ point: spot, id: hit(spot), event });
  };

  const cancel = (event) => {
    fingers.delete(event.pointerId);
    if (pinch) { pinch = null; return; }
    if (!pressed) return;
    pressed = false;
    onUp({ point: point(event), id: null, event, cancelled: true });
  };

  const wheel = (event) => {
    if (!event.deltaY) return;
    event.preventDefault();
    onZoom({ factor: Math.exp(-event.deltaY * WHEEL_RATE), point: point(event), event });
  };

  const menu = (event) => event.preventDefault();

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', menu);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', menu);
  };
}
