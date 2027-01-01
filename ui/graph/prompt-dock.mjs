// PIXIE ui/graph/prompt-dock: the card the picture asks with, and the room it
// is allowed. A card that would stand over the tag row is capped and scrolls
// instead of covering it; a card that fits is never touched.
import { mountPrompt } from './graph-prompt.mjs';

export function createPromptDock({ stage, getTagRowBounds }) {
  const host = document.createElement('div');
  host.className = 'graph-prompt';
  const prompt = mountPrompt(host, { onChange: () => queueMicrotask(clamp) });

  function clamp() {
    if (host.hidden) {
      if (host.style.maxHeight) host.style.maxHeight = '';
      if (host.style.overflowY) host.style.overflowY = '';
      return;
    }
    const row = getTagRowBounds?.();
    const clear = () => {
      if (host.style.maxHeight) host.style.maxHeight = '';
      if (host.style.overflowY) host.style.overflowY = '';
    };
    if (!row) { clear(); return; }
    // Only a card that stands over the row can crowd it: in the corner beside a
    // row that ends well short of it, the card has all the room it needs.
    const card = host.getBoundingClientRect();
    const stageBox = stage.getBoundingClientRect();
    if (card.right - stageBox.left < row.left || card.left - stageBox.left > row.right) {
      clear();
      return;
    }
    const room = Math.round(row.top - 26 - host.offsetTop);
    if (room <= 64) return;
    const capped = host.style.maxHeight;
    if (capped) host.style.maxHeight = '';
    const wanted = host.offsetHeight;
    if (wanted > room) {
      host.style.maxHeight = `${room}px`;
      host.style.overflowY = 'auto';
    } else if (capped) {
      host.style.overflowY = '';
    }
  }

  return { host, prompt, clamp };
}
