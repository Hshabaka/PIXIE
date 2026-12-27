// PIXIE ui/tags: the icon and colour pickers of one tag definition.
// Both lists come from the registered tokens, so a new icon or colour
// appears here the moment it is registered, and this is the only place
// the Tags screen builds them.
import { createIcon } from '../icons.mjs';

function select(label, values, current, onChange) {
  const element = document.createElement('select');
  element.className = 'tag-visual-select';
  element.setAttribute('aria-label', label);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    element.append(option);
  }
  element.value = current ?? values[0] ?? '';
  element.addEventListener('change', () => onChange(element.value));
  return element;
}

export function createTagVisuals(tag, { icons, colors }, handlers) {
  const row = document.createElement('div');
  row.className = 'tag-visuals';
  const preview = document.createElement('span');
  preview.className = 'tag-row-icon';
  preview.dataset.tagColor = tag.color ?? 'neutral';
  try {
    preview.append(createIcon(tag.icon ?? 'tag', { className: 'tag-glyph' }));
  } catch {
    preview.textContent = String(tag.icon ?? '#');
  }
  row.append(
    preview,
    select('Tag icon', icons, tag.icon ?? 'tag', handlers.onIcon),
    select('Tag colour', colors, tag.color ?? 'neutral', handlers.onColor),
  );
  return row;
}
