// PIXIE ui/graph/graph-search: the search card
// The search card: every page, wherever it hangs, found by name. A result says
// the branch it comes from, and a tap on it takes the picture there. The card
// owns its own field, its list and which branches are open; the view tells it
// what the pages are and what a jump means.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';
import { paintTreeLines } from '../outline/tree-lines.mjs';

export function createSearchPanel({ getPages, getGraph, onStep, onJump, onOpenChange }) {
  // The panel the bar's magnifier opens: one field and the pages that answer it,
  // with the branch each one hangs from so two pages of the same name can be
  // told apart.
  const panel = document.createElement('div');
  panel.className = 'graph-search';
  panel.hidden = true;
  const field = document.createElement('input');
  field.type = 'search';
  field.className = 'graph-search-input';
  field.placeholder = COPY.graph.search.placeholder;
  field.setAttribute('aria-label', COPY.graph.search.label);
  field.autocomplete = 'off';
  const rows = document.createElement('div');
  rows.className = 'graph-search-list';
  panel.append(field, rows);

  // Search: every page, wherever it hangs, found by name. A result says the
  // branch it comes from, and a tap on it opens that page in the picture.
  let open = false;
  // The pages as an outliner, the way he reads a list: each page a line under
  // the page it hangs from, a dot at its left in its own family colour, the
  // branch drawn as the lines Ultima draws (see tree-lines.mjs), and the arrow
  // that opens and closes a branch at the row's right end, where the page tree
  // and the app he pointed at keep it. Typing keeps the matches
  // and the line of parents above them, so a match is never shown without the
  // branch it belongs to.
  let openIds = new Set();
  let openReady = false;
  function pageKids() {
    const live = getPages().filter((page) => !page.deleted);
    const ids = new Set(live.map((page) => page.id));
    const kids = new Map();
    for (const page of live) {
      const parent = page.parentId && ids.has(page.parentId) ? page.parentId : null;
      const list = kids.get(parent) ?? [];
      list.push(page);
      kids.set(parent, list);
    }
    return kids;
  }
  // Every page whose name answers, plus the pages it hangs from, so the branch
  // a match belongs to stays on screen.
  function matchTrail(needle) {
    const byId = new Map(getPages().map((page) => [page.id, page]));
    const keep = new Set();
    for (const page of getPages()) {
      if (page.deleted) continue;
      if (!String(page.title ?? '').toLowerCase().includes(needle)) continue;
      let cursor = page;
      let guard = 0;
      while (cursor && guard < 80) {
        keep.add(cursor.id);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
        guard += 1;
      }
    }
    return keep;
  }
  function paint() {
    const needle = field.value.trim().toLowerCase();
    if (!openReady) {
      for (const page of getPages()) if (!page.deleted) openIds.add(page.id);
      openReady = true;
    }
    const kids = pageKids();
    const keep = needle ? matchTrail(needle) : null;
    const colour = new Map(getGraph().nodes
      .filter((node) => node.kind === 'page')
      .map((node) => [node.id, node.colorToken]));
    rows.replaceChildren();
    let shown = 0;
    const line = (page, depth) => {
      const open = keep ? true : openIds.has(page.id);
      const visibleKids = (kids.get(page.id) ?? []).filter((child) => !keep || keep.has(child.id));
      const hasKids = visibleKids.length > 0;
      const row = document.createElement('div');
      row.className = 'graph-search-row';
      row.style.setProperty('--d', String(depth));
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(depth + 1));
      row.dataset.id = page.id;
      row.dataset.parentId = page.parentId ?? '';
      row.dataset.level = String(depth);
      row.dataset.depth = String(Math.min(depth, 2));
      row.tabIndex = 0;
      if (hasKids) {
        row.classList.add('has-kids');
        if (open) row.classList.add('is-open');
        row.setAttribute('aria-expanded', String(open));
      }
      const chev = document.createElement('button');
      chev.type = 'button';
      chev.className = 'graph-search-chev';
      if (hasKids && keep) {
        // While a filter is on every branch is held open, so the chevron marks
        // the branch instead of offering a toggle that could not hide anything.
        chev.classList.add('is-open', 'is-static');
        chev.tabIndex = -1;
        chev.setAttribute('aria-hidden', 'true');
        chev.append(createIcon('chevron'));
      } else if (hasKids) {
        chev.setAttribute('aria-label', open ? COPY.graph.search.collapse(pageTitle(page)) : COPY.graph.search.expand(pageTitle(page)));
        chev.setAttribute('aria-expanded', String(open));
        if (open) chev.classList.add('is-open');
        chev.append(createIcon('chevron'));
        chev.addEventListener('click', (event) => {
          event.stopPropagation();
          if (openIds.has(page.id)) openIds.delete(page.id);
          else openIds.add(page.id);
          paint();
        });
      } else {
        chev.classList.add('is-leaf');
        chev.tabIndex = -1;
        chev.setAttribute('aria-hidden', 'true');
      }
      const dot = document.createElement('span');
      dot.className = 'graph-search-dot';
      // A page with no tag of its own wears the quiet grey of the column, not the
      // near-white a neutral tag maps to (his note of 1 Jan, fifth round).
      const token = colour.get(page.id);
      if (token && token !== 'neutral') dot.dataset.tagColor = token;
      const name = document.createElement('span');
      name.className = 'graph-search-name';
      name.textContent = pageTitle(page);
      if (needle && !String(page.title ?? '').toLowerCase().includes(needle)) {
        row.classList.add('is-trail');
      }
      row.append(dot, name, chev);
      row.addEventListener('click', () => onJump(page.id));
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onJump(page.id);
        }
      });
      rows.append(row);
      shown += 1;
      if (open) {
        for (const child of visibleKids) line(child, depth + 1);
      }
    };
    const roots = (kids.get(null) ?? []).filter((page) => !keep || keep.has(page.id));
    for (const page of roots) line(page, 0);
    if (!shown) {
      const empty = document.createElement('p');
      empty.className = 'graph-search-empty';
      empty.textContent = getPages().length ? COPY.graph.search.noMatch : COPY.graph.search.noPages;
      rows.append(empty);
      return;
    }
    // The branch lines are drawn from the rows that are on screen, so they are
    // drawn last, once every row of this answer is in place.
    paintTreeLines(rows, {
      rows: () => Array.from(rows.querySelectorAll('.graph-search-row')),
      dotOf: (row) => row.querySelector('.graph-search-dot'),
      childrenOf: (row) => Array.from(rows.querySelectorAll('.graph-search-row'))
        .filter((one) => one.dataset.parentId === row.dataset.id),
      roots: () => Array.from(rows.querySelectorAll('.graph-search-row[data-level="0"]')),
    });
  }
  function openPanel() {
    if (open) return;
    onStep();
    open = true;
    field.value = '';
    // Shown first, then painted: a hidden card measures as nothing, and the
    // branch lines are measured from the rows themselves.
    panel.hidden = false;
    paint();
    onOpenChange(true);
    // A finger that taps the magnifier has not asked for the keyboard: on a
    // touch screen the field waits for a second tap, and on a mouse it takes
    // the caret straight away.
    const finger = typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: coarse)').matches;
    if (!finger) queueMicrotask(() => field.focus());
  }
  function closePanel() {
    if (!open) return;
    open = false;
    panel.hidden = true;
    onOpenChange(false);
    if (document.activeElement === field) field.blur();
  }
  field.addEventListener('input', paint);
  // Escape closes the card from anywhere inside it, not only from the field:
  // once a row has the focus the way out must still work.
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    closePanel();
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = rows.querySelector('.graph-search-row');
      if (first) { event.preventDefault(); first.click(); }
    }
  });
  return {
    panel,
    open: openPanel,
    close: closePanel,
    toggle: () => { if (open) closePanel(); else openPanel(); },
    get isOpen() { return open; },
  };
}
