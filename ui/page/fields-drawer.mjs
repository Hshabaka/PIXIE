// PIXIE ui/page: the Fields card on the focused page.
// It lists the fields of every tag assigned to the page, grouped by
// tag, and writes a value through the one callback it is given. The
// card is the page's only field surface; the page itself keeps its
// title, text and children.
import { createFieldControl } from './field-controls.mjs';

function fieldRow(group, field, onValue) {
  const row = document.createElement('div');
  row.className = 'field-row';
  row.dataset.fieldId = field.id;
  const label = document.createElement('label');
  label.className = 'field-label';
  const name = document.createElement('span');
  name.className = 'field-name';
  name.textContent = field.name;
  label.append(name, createFieldControl(field, field.value, (value) => onValue(group, field, value)));
  row.append(label);
  return row;
}

function groupBlock(group, onValue) {
  const block = document.createElement('section');
  block.className = 'field-group';
  block.dataset.tagId = group.tagId;
  const title = document.createElement('p');
  title.className = 'field-group-title';
  title.dataset.tagColor = group.colorToken ?? 'neutral';
  title.textContent = `# ${group.tagName}`;
  block.append(title);
  for (const field of group.fields) block.append(fieldRow(group, field, onValue));
  if (!group.fields.length) {
    const empty = document.createElement('p');
    empty.className = 'field-empty';
    empty.textContent = 'This tag has no fields yet. Add them on the Tags screen.';
    block.append(empty);
  }
  return block;
}

export function renderFieldsDrawer(container, { groups, onValue }) {
  if (!groups.length) {
    const empty = document.createElement('p');
    empty.className = 'field-empty';
    empty.textContent = 'No tagged fields on this page. Assign a tag to fill its fields.';
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...groups.map((group) => groupBlock(group, onValue)));
}
