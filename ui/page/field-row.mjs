// PIXIE ui/page: one field in the Fields panel, as a read row that
// opens into its control. The row shows the label and the value with
// the icon its type deserves; tapping it swaps the value line for the
// control and focuses it, and a change or a blur puts the read row
// back. Nothing here writes: the control reports the one change.
import { createIcon } from '../icons.mjs';
import { createFieldControl } from './field-controls.mjs';

const TYPE_ICONS = {
  date: 'date', url: 'link', link: 'link', file: 'file',
  onedrive: 'file', dropbox: 'file', checkbox: 'check',
};

function optionLabel(field, value) {
  return (field.options ?? []).find((option) => option.id === value)?.label ?? '';
}

export function fieldValueText(field, value) {
  if (value === null || value === undefined || value === '') return 'Empty';
  if (field.type === 'checkbox') return value === true ? 'Done' : 'Not done';
  if (field.type === 'options') return optionLabel(field, value) || 'Empty';
  if (field.type === 'date') {
    const parsed = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' });
    }
  }
  return String(value);
}

function valueLine(field, value) {
  const line = document.createElement('span');
  line.className = 'field-value';
  const icon = TYPE_ICONS[field.type];
  if (icon) line.append(createIcon(icon, { className: 'field-value-icon' }));
  const text = document.createElement('span');
  text.className = 'field-value-text';
  text.textContent = fieldValueText(field, value);
  line.append(text);
  return line;
}

export function createFieldRow(group, field, onValue) {
  const row = document.createElement('div');
  row.className = 'field-row';
  row.dataset.fieldId = field.id;
  row.dataset.open = 'false';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'field-row-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', `${field.name}: ${fieldValueText(field, field.value)}`);
  const label = document.createElement('span');
  label.className = 'field-label';
  label.dataset.tagColor = group.colorToken ?? 'neutral';
  label.textContent = field.name;
  const value = document.createElement('span');
  value.className = 'field-value-wrap';
  value.append(valueLine(field, field.value), createIcon('down', { className: 'field-chevron' }));
  toggle.append(label, value);
  const editor = document.createElement('div');
  editor.className = 'field-editor';
  editor.hidden = true;
  const control = createFieldControl(field, field.value, (value) => {
    onValue(group, field, value);
  });
  control.addEventListener('change', () => close());
  control.addEventListener('blur', () => close());
  editor.append(control);
  function close() {
    row.dataset.open = 'false';
    toggle.setAttribute('aria-expanded', 'false');
    editor.hidden = true;
    toggle.focus();
  }
  toggle.addEventListener('click', () => {
    const open = row.dataset.open === 'true';
    row.dataset.open = open ? 'false' : 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    editor.hidden = open;
    if (!open) control.focus();
  });
  row.append(toggle, editor);
  return row;
}
