// PIXIE ui: single icon registry. Every icon shape lives here
// once; components choose placement, Theme owns size, stroke,
// and color. Adding or replacing an icon is a one-file change.
export const ICON_PATHS = {
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4.5 20c1.4-3.6 4-5.4 7.5-5.4s6.1 1.8 7.5 5.4'],
  outdent: ['M11 6l-6 6 6 6', 'M19 6l-6 6 6 6'],
  indent: ['M5 6l6 6-6 6', 'M13 6l6 6-6 6'],
  move: [
    'M12 3v18', 'M3 12h18',
    'M8.5 6.5L12 3l3.5 3.5', 'M8.5 17.5L12 21l3.5-3.5',
    'M6.5 8.5L3 12l3.5 3.5', 'M17.5 8.5L21 12l-3.5 3.5',
  ],
  delete: [
    'M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13',
    'M10 11v6', 'M14 11v6',
  ],
  tag: ['M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-9z', 'M7.5 7.5h.01'],
  up: ['M12 20V5', 'M5 12l7-7 7 7'],
  down: ['M12 4v15', 'M5 12l7 7 7-7'],
  date: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  reminder: ['M18 16v-5a6 6 0 1 0-12 0v5l-2 3h16z', 'M10 21a2 2 0 0 0 4 0'],
  device: ['M7 3h10v18H7z', 'M11 18h2'],
  sync: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 3v5h-5'],
  automation: ['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  advanced: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 4v6', 'M10 14v6'],
  star: ['M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z'],
  moon: ['M20 15.5A8.5 8.5 0 1 1 8.5 4a7 7 0 0 0 11.5 11.5z'],
  heart: ['M12 20s-7-4.3-9.3-8.1C1 8.4 3 5 6.4 5c2 0 3.4 1.1 5.6 3.4C14.2 6.1 15.6 5 17.6 5 21 5 23 8.4 21.3 11.9 19 15.7 12 20 12 20z'],
  briefcase: ['M4 8h16v11H4z', 'M9 8V5h6v3', 'M4 13h16'],
  check: ['M4 12.5l5 5L20 6.5'],
  dot: ['M12 12h.01'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  plus: ['M12 5v14', 'M5 12h14'],
  back: ['M15 5l-7 7 7 7'],
  chevron: ['M6 9l6 6 6-6'],
  // The same chevron turned up: the bar under a line reads up and down from one
  // pair of thin chevrons, not from the heavy arrows the ring wears.
  chevronUp: ['M6 15l6-6 6 6'],
  // The chevron turned round: the way on, not the way back.
  forward: ['M9 5l7 7-7 7'],
  // Out to the whole frame: the search card's own way in.
  search: ['M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M16 16l4.5 4.5'],
  // The filter: three lines, narrowing to the one answer.
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  // A paragraph: three lines of writing, the shortest one last.
  text: ['M5 7h14', 'M5 12h10', 'M5 17h7'],
  edit: ['M4 20h4L20 8l-4-4L4 16v4z', 'M14 6l4 4'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  link: ['M10 14a4 4 0 0 1 0-6l2-2a4 4 0 0 1 6 6l-1 1', 'M14 10a4 4 0 0 1 0 6l-2 2a4 4 0 0 1-6-6l1-1'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
  repeat: [
    'M17 3l4 4-4 4', 'M21 7H8a4 4 0 0 0-4 4',
    'M7 21l-4-4 4-4', 'M3 17h13a4 4 0 0 0 4-4',
  ],
};

export function createIcon(name, { className = '', label = '' } = {}) {
  const paths = ICON_PATHS[name];
  if (!paths) throw new Error(`unknown icon: ${name}`);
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
