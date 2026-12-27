// PIXIE ui/page: the Fields panel of the focused page.
// One panel flush inside the page surface, headed by the tag and its
// field count, then a read row per field that opens into its control.
// It writes through the one callback it is given, so the panel never
// owns a value of its own.
import { createFieldRow } from './field-row.mjs';

function groupBlock(group, onValue) {
  const block = document.createElement('section');
  block.className = 'field-group';
  block.dataset.tagId = group.tagId;
  const head = document.createElement('p');
  head.className = 'field-group-title';
  const chip = document.createElement('span');
  chip.className = 'field-group-chip';
  chip.dataset.tagColor = group.colorToken ?? 'neutral';
  chip.textContent = `# ${group.tagName}`;
  head.append(chip);
  const count = document.createElement('span');
  count.className = 'field-group-count';
  count.textContent = `${group.fields.length} ${group.fields.length === 1 ? 'field' : 'fields'}`;
  head.append(count);
  block.append(head);
  for (const field of group.fields) block.append(createFieldRow(group, field, onValue));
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
