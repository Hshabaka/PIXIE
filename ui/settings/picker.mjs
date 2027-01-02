// PIXIE ui/settings: one square drop list, used by Settings > Tags for
// the tag, icon, and color choices. It renders a button and a panel of
// options, keeps selection and keyboard behavior, and reports the chosen
// value to its owner. Appearance is Theme classes; the owner supplies
// items and decides what a choice means.
import { createIcon } from '../icons.mjs';

function optionContent(item) {
  const parts = [];
  if (item.icon) {
    parts.push(createIcon(item.icon, { className: 'picker-option-icon' }));
  } else if (item.color) {
    const dot = document.createElement('span');
    dot.className = 'picker-swatch';
    dot.dataset.tagColor = item.color;
    parts.push(dot);
  } else if (item.themeSwatch) {
    const dot = document.createElement('span');
    dot.className = 'picker-swatch';
    dot.dataset.themeSwatch = item.themeSwatch;
    parts.push(dot);
  }
  const label = document.createElement('span');
  label.className = 'picker-option-label';
  label.textContent = item.label;
  parts.push(label);
  return parts;
}

export function createPicker({
  id, label, items = [], value = '', columns = 1, onSelect = null, onClose = null,
  multiple = false,
}) {
  const root = document.createElement('div');
  root.className = 'picker';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.className = 'picker-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-label', label);
  const shown = document.createElement('span');
  shown.className = 'picker-value';
  button.append(shown, createIcon('chevron', { className: 'picker-caret' }));
  const panel = document.createElement('div');
  panel.className = `picker-panel picker-columns-${columns}`;
  panel.setAttribute('role', 'listbox');
  if (multiple) panel.setAttribute('aria-multiselectable', 'true');
  panel.setAttribute('aria-label', label);
  panel.hidden = true;
  root.append(button, panel);

  let current = value;
  // Multiple mode toggles values in place and stays open, so a page can
  // carry several tags chosen one after another; the owner remains the
  // authority and confirms each toggle through setValue.
  let selected = new Set(multiple && Array.isArray(value) ? value : []);
  let options = [];

  function renderShown() {
    if (multiple) {
      const names = items.filter((entry) => selected.has(entry.value))
        .map((entry) => entry.label);
      shown.replaceChildren(document.createTextNode(
        names.length ? names.join(', ') : 'None'));
      button.setAttribute('aria-label',
        `${label}: ${names.length ? names.join(', ') : 'none'}`);
      for (const option of options) {
        option.setAttribute('aria-selected',
          String(selected.has(option.dataset.pickerValue)));
      }
      return;
    }
    const item = items.find((entry) => entry.value === current);
    shown.replaceChildren(...(item ? optionContent(item) : [document.createTextNode('None')]));
    button.setAttribute('aria-label', `${label}: ${item ? item.label : 'none'}`);
    for (const option of options) {
      option.setAttribute('aria-selected', String(option.dataset.pickerValue === current));
    }
  }

  function close({ focusButton = false } = {}) {
    if (panel.hidden) return;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    if (focusButton) button.focus();
    // Every close path reports: the owner clears "which line's picker is
    // open", otherwise the next list render mounts it open again.
    onClose?.();
  }

  function onOutside(event) {
    if (!root.contains(event.target)) close();
  }

  function choose(next) {
    if (multiple) {
      if (selected.has(next)) selected.delete(next); else selected.add(next);
      renderShown();
      onSelect?.(next);
      return;
    }
    current = next;
    renderShown();
    // The choice is reported before the close: a close clears the owner's
    // "which row is open" state, and the choice still needs it.
    onSelect?.(next);
    close({ focusButton: true });
  }

  // Inside the Settings popup the list is a fixed sheet under its button:
  // the popup scrolls its own content, and an absolute panel would be cut
  // by that scroll box.
  function placePanel() {
    const frame = root.closest('.settings-popup')?.getBoundingClientRect();
    if (!frame) return;
    // The panel opens inside the popup's own box, so it never spills over
    // the work area: width covers the longest label, and the height stops
    // at the popup edge with the panel scrolling instead of growing.
    const box = button.getBoundingClientRect();
    const width = Math.max(96, Math.min(Math.max(box.width, 176), frame.width - 16));
    const below = frame.bottom - box.bottom - 8;
    const above = box.top - frame.top - 8;
    panel.style.position = 'fixed';
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.min(box.left, frame.right - width - 8)}px`;
    if (below >= 160 || below >= above) {
      panel.style.top = `${box.bottom + 4}px`;
      panel.style.bottom = 'auto';
      panel.style.maxHeight = `${Math.max(96, below)}px`;
    } else {
      panel.style.top = 'auto';
      panel.style.bottom = `${window.innerHeight - box.top + 4}px`;
      panel.style.maxHeight = `${Math.max(96, above)}px`;
    }
  }

  function open() {
    if (!panel.hidden) return;
    panel.hidden = false;
    placePanel();
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    const first = options.find((node) => (multiple
      ? selected.has(node.dataset.pickerValue)
      : node.dataset.pickerValue === current)) ?? options[0];
    first?.focus();
  }

  function moveFocus(event) {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = options.indexOf(document.activeElement);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? options.length - 1
        : (index + step + options.length) % options.length;
    options[next]?.focus();
  }

  function setItems(nextItems, nextValue = current) {
    items = nextItems;
    if (multiple) selected = new Set(Array.isArray(nextValue) ? nextValue : []);
    else current = nextValue;
    options = items.map((item) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'picker-option';
      option.setAttribute('role', 'option');
      option.dataset.pickerValue = item.value;
      option.dataset.pickerKind = item.kind ?? 'option';
      option.setAttribute('aria-selected', String(multiple
        ? selected.has(item.value) : item.value === current));
      option.append(...optionContent(item));
      option.addEventListener('click', () => choose(item.value));
      option.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close({ focusButton: true });
          return;
        }
        moveFocus(event);
      });
      return option;
    });
    panel.replaceChildren(...options);
    renderShown();
  }

  button.addEventListener('click', () => {
    if (panel.hidden) open(); else close();
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (panel.hidden) open();
    }
    if (event.key === 'Escape') close({ dismissed: true });
  });

  setItems(items, value);

  return {
    element: root,
    get value() { return multiple ? [...selected] : current; },
    setItems,
    setValue: (next) => {
      if (multiple) selected = new Set(Array.isArray(next) ? next : []);
      else current = next;
      renderShown();
    },
    open,
    close,
  };
}
