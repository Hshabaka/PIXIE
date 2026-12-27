// PIXIE ui/page: one control per tag field type.
// The control is chosen from the field's registered type, never from
// the value, so an empty field still shows the input it will take.
// Every control reports a single change event; typing never
// re-renders the drawer under the cursor.
function textControl(field, value, onValue, kind = 'text') {
  const input = document.createElement('input');
  input.type = kind;
  input.className = 'field-input';
  input.value = value === null || value === undefined ? '' : String(value);
  input.setAttribute('aria-label', field.name);
  if (kind === 'text' || kind === 'url') {
    input.addEventListener('change', () => onValue(input.value));
  }
  return input;
}

function dateControl(field, value, onValue) {
  const input = textControl(field, value ? String(value).slice(0, 10) : '', () => {}, 'date');
  input.addEventListener('change', () => onValue(input.value ? String(input.value) : null));
  return input;
}

function numberControl(field, value, onValue) {
  const input = textControl(field, value ?? '', () => {}, 'number');
  input.addEventListener('change', () => onValue(input.value === '' ? null : Number(input.value)));
  return input;
}

function checkboxControl(field, value, onValue) {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'field-checkbox';
  input.checked = value === true;
  input.setAttribute('aria-label', field.name);
  input.addEventListener('change', () => onValue(input.checked));
  return input;
}

function optionsControl(field, value, onValue) {
  const select = document.createElement('select');
  select.className = 'field-select';
  select.setAttribute('aria-label', field.name);
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'None';
  select.append(empty);
  for (const option of field.options ?? []) {
    const entry = document.createElement('option');
    entry.value = option.id;
    entry.textContent = option.label;
    select.append(entry);
  }
  select.value = value ?? '';
  select.addEventListener('change', () => onValue(select.value || null));
  return select;
}

export function createFieldControl(field, value, onValue) {
  if (field?.type === 'checkbox') return checkboxControl(field, value, onValue);
  if (field?.type === 'options') return optionsControl(field, value, onValue);
  if (field?.type === 'date') return dateControl(field, value, onValue);
  if (field?.type === 'number') return numberControl(field, value, onValue);
  if (field?.type === 'url') return textControl(field, value, onValue, 'url');
  return textControl(field, value, onValue, 'text');
}
