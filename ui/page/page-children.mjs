// PIXIE ui/page: the lines under the focused page. It renders the
// page's descendants with the same row component Home uses, so a
// child looks the same in both places, and reports the open intent
// it is given. Selection and the edit bar stay on Home.
import { renderHomeOutline } from '../outline/home-outline.mjs';

export function renderPageChildren(container, rows, { focusedId, onOpen }) {
  renderHomeOutline(container, rows, {
    selectedId: null,
    focusedId,
    actionState: null,
    panel: null,
    onSelect: () => {},
    onOpen,
    onAction: () => {},
  });
}
