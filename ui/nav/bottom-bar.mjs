// PIXIE ui/nav/bottom-bar: the mobile bar. Three icons bunched in the centre
// with a dot under the active one, and the active mode named in stretched
// caps underneath. Rendering only; ui/app/nav-render owns the mode.
import { createIcon } from '../icons.mjs';

const TABS = [
  { mode: 'hashtags', icon: 'tag', name: 'Hashtags' },
  { mode: 'notes', icon: 'book', name: 'Notes' },
  { mode: 'tasks', icon: 'check', name: 'Tasks' },
];

export function renderBottomBar(container, { mode }, onPick) {
  if (!container) return;
  if (container.dataset.signature === mode) return;
  container.dataset.signature = mode;
  const row = document.createElement('div');
  row.className = 'bottom-row';
  for (const tab of TABS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bottom-tab';
    if (tab.mode === mode) button.classList.add('is-active');
    button.dataset.mode = tab.mode;
    button.setAttribute('aria-label', tab.name);
    button.setAttribute('aria-pressed', String(tab.mode === mode));
    const icon = document.createElement('span');
    icon.className = 'bottom-icon';
    icon.append(createIcon(tab.icon));
    const dot = document.createElement('span');
    dot.className = 'bottom-dot';
    button.append(icon, dot);
    button.addEventListener('click', () => onPick(tab.mode));
    row.append(button);
  }
  const name = document.createElement('span');
  name.className = 'bottom-name';
  name.textContent = TABS.find((tab) => tab.mode === mode)?.name ?? '';
  container.replaceChildren(row, name);
}
