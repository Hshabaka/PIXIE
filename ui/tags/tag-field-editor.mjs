// PIXIE ui/tags: the field editor inside a tag's detail.
// Each row edits one definition field in place: its name, its type,
// its order, or its removal. Adding a field asks for a name and a
// type only; every one of these is a definition write, never a page
// write, so editing fields here rewrites no page.
import { fieldTypeOptions } from './field-types.mjs';

function actionButton(label, text, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tag-field-action';
  button.setAttribute('aria-label', label);
  button.textContent = text;
  button.addEventListener('click', onClick);
  return button;
}

function fieldRow(field, handlers) {
  const row = document.createElement('div');
  row.className = 'tag-field-row';
  row.dataset.fieldId = field.id;
  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'tag-field-name';
  name.value = field.name;
  name.setAttribute('aria-label', `Field name for ${field.name}`);
  name.addEventListener('change', () => handlers.onRename(field, name.value));
  const type = document.createElement('select');
  type.className = 'tag-field-type';
  type.setAttribute('aria-label', `Field type for ${field.name}`);
  for (const option of fieldTypeOptions()) {
    const entry = document.createElement('option');
    entry.value = option.value;
    entry.textContent = option.label;
    type.append(entry);
  }
  type.value = field.type;
  type.addEventListener('change', () => handlers.onRetype(field, type.value));
  row.append(name, type,
    actionButton(`Move ${field.name} up`, '↑', () => handlers.onMove(field, -1)),
    actionButton(`Move ${field.name} down`, '↓', () => handlers.onMove(field, 1)),
    actionButton(`Remove ${field.name}`, '×', () => handlers.onRemove(field)));
  return row;
}

export function renderTagFieldEditor(container, { fields, handlers }) {
  const list = document.createElement('div');
  list.className = 'tag-field-list';
  for (const field of fields) list.append(fieldRow(field, handlers));
  if (!fields.length) {
    const empty = document.createElement('p');
    empty.className = 'tag-empty';
    empty.textContent = 'No fields. Add one below to give this tag typed inputs.';
    list.append(empty);
  }
  container.replaceChildren(list);
}

export function renderAddFieldForm(container, onAdd) {
  const form = document.createElement('div');
  form.className = 'tag-add-field';
  const name = document.createElement('input');
  name.type = 'text';
  name.className = 'tag-add-name';
  name.placeholder = 'Field name';
  name.setAttribute('aria-label', 'New field name');
  const type = document.createElement('select');
  type.className = 'tag-add-type';
  type.setAttribute('aria-label', 'New field type');
  for (const option of fieldTypeOptions()) {
    const entry = document.createElement('option');
    entry.value = option.value;
    entry.textContent = option.label;
    type.append(entry);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tag-add-submit';
  add.textContent = 'Add field';
  add.addEventListener('click', () => {
    if (!name.value.trim()) return;
    onAdd(name.value.trim(), type.value);
    name.value = '';
  });
  form.append(name, type, add);
  container.replaceChildren(form);
}
