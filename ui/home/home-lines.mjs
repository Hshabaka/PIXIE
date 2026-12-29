// PIXIE ui/home/home-lines: the Home list. One line per page, the tag it
// carries and its words on the left, a tag, an edit and a delete beside them.
// Rendering only: the lines and the callbacks come from ui/app.
import { createIcon } from '../icons.mjs';

function tagChip(tag) {
  const chip = document.createElement('span');
  chip.className = 'home-line-tag';
  if (tag.color) chip.dataset.tagColor = tag.color;
  if (tag.icon) chip.append(createIcon(tag.icon, { className: 'home-line-tag-icon' }));
  // Without an icon the chip would be an empty coloured pill on a phone,
  // where the name is hidden; the class keeps the name readable there.
  if (!tag.icon) chip.classList.add('home-line-tag-named');
  const name = document.createElement('span');
  name.className = 'home-line-tag-name';
  name.textContent = tag.name;
  chip.append(name);
  return chip;
}

function lineItem(line, {
  editingId, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId,
}) {
  const item = document.createElement('li');
  item.className = 'home-line';
  item.dataset.pageId = line.id;
  if (editingId === line.id) {
    const input = document.createElement('input');
    input.className = 'home-line-input';
    input.type = 'text';
    input.value = line.text;
    input.setAttribute('aria-label', 'Edit line');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); onRename(line.id, input.value); }
      if (event.key === 'Escape') { event.preventDefault(); onRename(line.id, null); }
    });
    item.append(input);
    queueMicrotask(() => { input.focus(); input.select(); });
    return item;
  }
  const text = document.createElement('span');
  text.className = 'home-line-text';
  text.textContent = line.text;
  const actions = document.createElement('span');
  actions.className = 'home-line-actions';
  const tagButton = document.createElement('button');
  tagButton.type = 'button';
  tagButton.className = 'home-line-tag-button';
  tagButton.dataset.lineAction = 'tag';
  tagButton.setAttribute('aria-label', `Tag ${line.text}`);
  tagButton.setAttribute('aria-expanded', String(tagPickerLineId === line.id));
  tagButton.append(createIcon('tag', { className: 'home-line-icon' }));
  tagButton.addEventListener('click', () => onTag(line.id));
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'home-line-edit';
  edit.setAttribute('aria-label', `Edit ${line.text}`);
  edit.append(createIcon('edit', { className: 'home-line-icon' }));
  edit.addEventListener('click', () => onEdit(line.id));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'home-line-delete';
  remove.setAttribute('aria-label', `Delete ${line.text}`);
  remove.append(createIcon('delete', { className: 'home-line-icon' }));
  remove.addEventListener('click', () => onDelete(line.id));
  actions.append(tagButton, edit, remove);
  if (line.tag) item.append(tagChip(line.tag));
  item.append(text, actions);
  if (tagPickerLineId === line.id && tagPicker) {
    const holder = document.createElement('div');
    holder.className = 'home-line-tag-picker';
    holder.append(tagPicker.element);
    item.append(holder);
  }
  return item;
}

export function renderHomeLines(container, lines, {
  editingId, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId,
}) {
  const signature = JSON.stringify([lines, editingId, tagPickerLineId]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!lines.length) {
    const empty = document.createElement('li');
    empty.className = 'home-empty';
    empty.textContent = 'No lines yet. Write one below and press Enter.';
    container.replaceChildren(empty);
    return;
  }
  const list = document.createDocumentFragment();
  for (const line of lines) {
    list.append(lineItem(line, {
      editingId, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId,
    }));
  }
  container.replaceChildren(list);
  // Opened after the nodes are in the document, so focus lands on a live
  // option and the button's expanded state matches what is on screen.
  if (tagPickerLineId && tagPicker) tagPicker.open();
}
