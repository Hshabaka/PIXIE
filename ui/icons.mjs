// PIXIE ui: single icon registry. Every icon shape lives here
// once; components choose placement, Theme owns size, stroke,
// and color. Adding or replacing an icon is a one-file change.
const ICON_PATHS = {
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20c1.4-3.6 4-5.4 7.5-5.4s6.1 1.8 7.5 5.4'],
  outdent: ['M11 6l-6 6 6 6', 'M19 6l-6 6 6 6'],
  indent: ['M5 6l6 6-6 6', 'M13 6l6 6-6 6'],
  move: [
    'M12 3v18', 'M3 12h18',
    'M8.5 6.5L12 3l3.5 3.5', 'M8.5 17.5L12 21l3.5-3.5',
    'M6.5 8.5L3 12l3.5 3.5', 'M17.5 8.5L21 12l-3.5 3.5',
  ],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  delete: [
    'M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13',
    'M10 11v6', 'M14 11v6',
  ],
  tag: ['M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-9z', 'M7.5 7.5h.01'],
  up: ['M12 20V5', 'M5 12l7-7 7 7'],
  back: ['M15 5l-7 7 7 7'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  chevron: ['M6 9l6 6 6-6'],
  pulse: ['M3 13h4l2.5-6 3 12 2.5-6h6'],
  down: ['M12 4v15', 'M5 12l7 7 7-7'],
  date: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  reminder: ['M18 16v-5a6 6 0 1 0-12 0v5l-2 3h16z', 'M10 21a2 2 0 0 0 4 0'],
  device: ['M7 3h10v18H7z', 'M11 18h2'],
  sync: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 3v5h-5'],
  automation: ['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  advanced: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 4v6', 'M10 14v6'],
  book: ['M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2z', 'M8 3v18'],
  cart: ['M3 5h2l2.5 10h9L19 8H6', 'M9 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2z', 'M17 19a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
  mail: ['M3 6h18v12H3z', 'M3 7l9 6 9-6'],
  camera: ['M4 8h4l2-2h4l2 2h4v11H4z', 'M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  music: ['M9 18V6l10-2v12', 'M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'M19 16a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'],
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
  money: ['M3 7h18v10H3z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  food: ['M5 3v8a3 3 0 0 0 6 0V3', 'M8 11v10', 'M17 3c-1.5 1.5-2 3-2 5s.5 3 2 3v10'],
  idea: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3 11v2h6v-2a6 6 0 0 0-3-11z'],
  travel: ['M2 14l20-8-4 10-6 1-3 5-2-4-5-1z'],
  call: ['M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 6a2 2 0 0 1 2-2z'],
  health: ['M12 4v16', 'M4 12h16'],
  star: ['M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z'],
  moon: ['M20 15.5A8.5 8.5 0 1 1 8.5 4a7 7 0 0 0 11.5 11.5z'],
  heart: ['M12 20s-7-4.3-9.3-8.1C1 8.4 3 5 6.4 5c2 0 3.4 1.1 5.6 3.4C14.2 6.1 15.6 5 17.6 5 21 5 23 8.4 21.3 11.9 19 15.7 12 20 12 20z'],
  briefcase: ['M4 8h16v11H4z', 'M9 8V5h6v3', 'M4 13h16'],
  check: ['M4 12.5l5 5L20 6.5'],
  dot: ['M12 12h.01'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  plus: ['M12 5v14', 'M5 12h14'],
  pin: ['M9 3h6l-.7 5.5 3.2 3.5H6.5l3.2-3.5z', 'M12 12v9'],
  at: ['M16 12a4 4 0 1 1-4-4', 'M16 8v5a2 2 0 0 0 4 0v-1a8 8 0 1 0-3.2 6.4'],
  doc: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  panel: ['M4 5h16v14H4z', 'M9 5v14'],
  repeat: [
    'M17 3l4 4-4 4', 'M21 7H8a4 4 0 0 0-4 4',
    'M7 21l-4-4 4-4', 'M3 17h13a4 4 0 0 0 4-4',
  ],
};

// Every shape name this registry can draw. Stored icon tokens
// (core/visual-tokens, re-exported by features/theme) must be a
// subset; the rest are UI-only chrome icons.
export const ICON_NAMES = Object.freeze(Object.keys(ICON_PATHS));

// Stored records may carry a legacy icon token or one emoji grapheme
// (core/visual-tokens preserves both on read). Rendering must never crash
// on them: an emoji draws as itself, any other unknown token falls back
// to the plain document shape instead of taking the whole list down.
const SYMBOL_ICON = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*$/u;

export function createIcon(name, { className = '', label = '' } = {}) {
  const value = typeof name === 'string' ? name.trim() : '';
  if (value && !ICON_PATHS[value] && SYMBOL_ICON.test(value)) {
    const symbol = document.createElement('span');
    symbol.className = 'icon-symbol';
    if (className) symbol.classList.add(className);
    symbol.textContent = value;
    if (label) {
      symbol.setAttribute('role', 'img');
      symbol.setAttribute('aria-label', label);
    } else {
      symbol.setAttribute('aria-hidden', 'true');
    }
    return symbol;
  }
  const paths = ICON_PATHS[value] ?? ICON_PATHS.doc;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('focusable', 'false');
  if (className) svg.classList.add(className);
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = label;
    svg.append(title);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
