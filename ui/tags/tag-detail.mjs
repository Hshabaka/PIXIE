// PIXIE ui/tags: one tag's detail panel.
// The name, the task flag and the fields are the definition; the
// page list is every page that carries the tag. Editing anything
// here is a definition write, and the page list is read from live
// pages, so a rename or retype never touches a page.
import { fieldTypeLabel } from './field-types.mjs';
import { renderAddFieldForm, renderTagFieldEditor } from './tag-field-editor.mjs';
import { createTagVisuals } from './tag-visuals.mjs';

function chips(tag) {
  const row = document.createElement('div');
  row.className = 'tag-field-chips';
  for (const field of tag.fields ?? []) {
    const chip = document.createElement('span');
    chip.className = 'tag-field-chip';
    const name = document.createElement('span');
    name.className = 'tag-field-chip-name';
    name.textContent = field.name;
    chip.append(name);
    const label = fieldTypeLabel(field.type);
    if (label.toLowerCase() !== field.name.toLowerCase()) {
      const type = document.createElement('em');
      type.className = 'tag-field-chip-type';
      type.textContent = label;
      chip.append(type);
    }
    row.append(chip);
  }
  if (!(tag.fields ?? []).length) {
    const empty = document.createElement('p');
    empty.className = 'tag-empty';
    empty.textContent = 'No fields on this tag yet.';
    row.append(empty);
  }
  return row;
}

function pagesList(pages, onOpenPage) {
  const list = document.createElement('ul');
  list.className = 'tag-detail-pages';
  for (const page of pages) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tag-page-row';
    button.textContent = page.title || '(untitled)';
    button.addEventListener('click', () => onOpenPage(page.id));
    item.append(button);
    list.append(item);
  }
  if (!pages.length) {
    const empty = document.createElement('p');
    empty.className = 'tag-empty';
    empty.textContent = 'No page carries this tag yet.';
    list.append(empty);
  }
  return list;
}

export function renderTagDetail(container, { tag, pages, visuals, handlers }) {
  const card = document.createElement('section');
  card.className = 'tag-detail-card';
  const head = document.createElement('div');
  head.className = 'tag-detail-head';
  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'tag-detail-name';
  name.value = tag.name;
  name.setAttribute('aria-label', 'Tag name');
  name.addEventListener('change', () => handlers.onTagRename(name.value));
  const task = document.createElement('label');
  task.className = 'tag-task';
  const taskBox = document.createElement('input');
  taskBox.type = 'checkbox';
  taskBox.checked = tag.task === true;
  taskBox.addEventListener('change', () => handlers.onTask(taskBox.checked));
  task.append(taskBox, document.createTextNode(' Task'));
  const count = document.createElement('span');
  count.className = 'tag-detail-count';
  count.textContent = `${pages.length} pages`;
  head.append(name, task, count);
  const visualRow = createTagVisuals(tag, visuals, {
    onIcon: handlers.onIcon,
    onColor: handlers.onColor,
  });
  const fields = document.createElement('div');
  fields.className = 'tag-detail-fields';
  renderTagFieldEditor(fields, { fields: tag.fields ?? [], handlers });
  const add = document.createElement('div');
  add.className = 'tag-detail-add';
  renderAddFieldForm(add, handlers.onAddField);
  card.append(head, visualRow, chips(tag), fields, add, pagesList(pages, handlers.onOpenPage));
  container.replaceChildren(card);
}
