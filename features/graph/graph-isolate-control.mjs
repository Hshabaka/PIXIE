// PIXIE features/graph: the one control that turns ISOLATE on and back off.
// Its label, pressed state and whether it is shown at all come from the two
// ids, never from a value captured during an earlier render, so a tap on a dot
// makes the control usable at once and the press acts on the current node.
export function isolateControlState(selectedId, isolatedId) {
  const shown = Boolean(selectedId || isolatedId);
  const pressed = Boolean(isolatedId);
  return { hidden: !shown, pressed, label: pressed ? 'SHOW ALL' : 'ISOLATE' };
}
