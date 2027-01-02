// PIXIE ui/windowed-list: bounded rendering for long lists. A list
// of thousands draws one window of rows plus a reveal sentinel;
// scrolling the sentinel into view (or activating it from the
// keyboard) widens the window by one chunk and redraws through the
// owner's own render, so menus, pickers and editing rows anchored
// inside the window keep working exactly as before. The window is
// keyed by the list's identity (scope/search): a new identity
// starts at the first window again, the same identity keeps its
// revealed depth across ordinary re-renders.

export const WINDOW_SIZE = 80;

// Cheap invalidation signature: a rolling hash over one short key
// string per row. Building it is linear in the rows but never
// materialises a JSON copy of the whole list, and equal lists hash
// equal so an unchanged render can skip rebuilding the DOM (and
// the focus inside it) entirely.
export function rowsSignature(rows, keyOf) {
  let hash = 2166136261;
  const mix = (text) => {
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 16777619);
  };
  mix(String(rows.length));
  for (const row of rows) mix(String(keyOf(row)));
  return (hash >>> 0).toString(36);
}

function sectionState(container, section, key) {
  if (!container.__pixieWindows) container.__pixieWindows = new Map();
  let state = container.__pixieWindows.get(section);
  if (!state || state.key !== key) {
    state?.observer?.disconnect();
    state = { key, limit: WINDOW_SIZE, observer: null, rerender: null };
    container.__pixieWindows.set(section, state);
  }
  return state;
}

// How many of `total` rows to draw now. `ensureIndex` is a row that
// must be in the DOM (the editing row, the open menu or picker, the
// selected scope): the window widens to include it rather than
// leaving its anchor undrawn. `rerender` is the owner's render,
// replayed when the sentinel reveals the next chunk.
export function windowLimit(container, section, key, total, {
  ensureIndex = -1, rerender = null,
} = {}) {
  const state = sectionState(container, section, key);
  if (rerender) state.rerender = rerender;
  if (ensureIndex >= state.limit) {
    state.limit = Math.ceil((ensureIndex + 1) / WINDOW_SIZE) * WINDOW_SIZE;
  }
  return Math.min(state.limit, total);
}

export function revealWindow(container, section) {
  const state = container.__pixieWindows?.get(section);
  if (!state) return false;
  state.observer?.disconnect();
  state.observer = null;
  state.limit += WINDOW_SIZE;
  state.rerender?.();
  return true;
}

// The sentinel is a real button naming how much is shown, so the
// next chunk is reachable by keyboard and touch as well as by
// scrolling; an IntersectionObserver reveals it automatically when
// it scrolls into view where the platform provides one.
export function windowSentinel(container, section, { shown, total, label }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'window-sentinel';
  button.dataset.windowSentinel = section;
  button.textContent = `Show more ${label} (${shown} of ${total})`;
  button.setAttribute('aria-label',
    `Show more ${label}, showing ${shown} of ${total}`);
  button.addEventListener('click', () => revealWindow(container, section));
  const state = container.__pixieWindows?.get(section);
  if (state && typeof IntersectionObserver === 'function') {
    state.observer?.disconnect();
    state.observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        revealWindow(container, section);
      }
    });
    state.observer.observe(button);
  }
  return button;
}
