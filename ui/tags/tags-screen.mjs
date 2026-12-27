// PIXIE ui/tags: the Tags screen list.
// One row per definition: its color block, name, the field names it
// defines, and how many pages carry it. A stored symbol icon renders
// as that symbol; a registered icon name renders as the shared icon.
import { createIcon } from '../icons.mjs';

function glyph(tag) {
  const block = document.createElement('span');
  block.className = 'tag-row-icon';
  block.dataset.tagColor = tag.color ?? 'neutral';
  try {
    block.append(createIcon(tag.icon ?? 'tag', { className: 'tag-glyph' }));
  } catch {
    block.textContent = String(tag.icon ?? '#');
  }
  return block;
}

function row(tag, selectedId, onSelect) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tag-row';
  button.dataset.tagId = tag.id;
  button.dataset.selected = String(tag.id === selectedId);
  button.setAttribute('aria-label', `Open tag ${tag.name}`);
  const body = document.createElement('span');
  body.className = 'tag-row-text';
  const name = document.createElement('span');
  name.className = 'tag-row-name';
  name.textContent = tag.name;
  const fields = document.createElement('span');
  fields.className = 'tag-row-fields';
  fields.textContent = tag.deleted
    ? 'Deleted'
    : (tag.fields ?? []).map((field) => field.name).join(' · ') || 'No fields yet';
  body.append(name, fields);
  if (tag.task) {
    const task = document.createElement('span');
    task.className = 'tag-row-task';
    task.textContent = 'task';
    name.append(' ', task);
  }
  const count = document.createElement('span');
  count.className = 'tag-row-count';
  count.textContent = String(tag.assignedCount ?? 0);
  const chevron = document.createElement('span');
  chevron.className = 'tag-row-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  button.append(glyph(tag), body, count, chevron);
  button.addEventListener('click', () => onSelect(tag.id));
  item.append(button);
  return item;
}

export function renderTagsScreen(container, { tags, selectedId, onSelect }) {
  if (!tags.length) {
    const empty = document.createElement('p');
    empty.className = 'tag-empty';
    empty.textContent = 'No tags yet. Create one to give pages typed fields.';
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...tags.map((tag) => row(tag, selectedId, onSelect)));
}
