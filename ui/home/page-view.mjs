// PIXIE ui/home/page-view: the opened page. A clean writing surface: a
// back control, the page name as an editable title, the day it was
// created under it, its tags under the name, a body that grows as it is
// typed into, and its child pages under the body with a way to add one.
// Rendering only; the page, its children and the callbacks come from
// ui/app.
import { pageBodyText } from '../../features/pages/home-lines.mjs';
import { createIcon } from '../icons.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function createdLabel(iso) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const date = new Date(at);
  return `Created ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

// The page's own dated fields, when set, shown above the inputs its
// tags define.
function fieldLabel(page) {
  const parts = [];
  if (page.date) parts.push(`Date ${String(page.date).slice(0, 10)}`);
  if (page.reminderAt) {
    const at = new Date(page.reminderAt);
    if (!Number.isNaN(at.getTime())) {
      parts.push(`Reminder ${at.toLocaleString()}`);
    }
  }
  if (page.repeat) parts.push(`Repeats ${page.repeat}`);
  return parts.join(' · ');
}

const FIELD_INPUT_TYPES = {
  text: 'text', number: 'number', date: 'date', link: 'text',
  checkbox: 'checkbox',
};

function fieldInput(container, tag, field, value) {
  const label = document.createElement('label');
  label.className = 'settings-field';
  const name = document.createElement('span');
  name.className = 'settings-field-label';
  name.textContent = `${String(tag.name).replace(/^#/, '')} \u00b7 ${field.name}`;
  const input = document.createElement('input');
  input.type = FIELD_INPUT_TYPES[field.type] ?? 'text';
  input.dataset.tagId = tag.id;
  input.dataset.fieldId = field.id;
  input.setAttribute('aria-label', name.textContent);
  if (field.type === 'link') input.inputMode = 'url';
  if (field.type === 'number') input.inputMode = 'decimal';
  if (field.type === 'checkbox') {
    input.checked = value === true;
    label.append(input, name);
  } else {
    input.value = value === null || value === undefined ? '' : String(value);
    label.append(name, input);
  }
  // A value this build cannot represent in the input (written by a
  // newer build) is shown read-only, never silently rewritten.
  if (value && typeof value === 'object') {
    input.value = JSON.stringify(value);
    input.disabled = true;
  }
  input.addEventListener('change', () => {
    // An invalid number/date reads as empty in the browser; that
    // must never clear a stored value, so restore and save nothing.
    if (input.validity && !input.validity.valid) {
      input.value = value === null || value === undefined ? '' : String(value);
      return;
    }
    container.pageCallbacks?.onFieldValue?.(
      tag.id, field, field.type === 'checkbox' ? input.checked : input.value);
  });
  return label;
}

// Inputs generated from the tags on the page, plus any stored value
// whose field definition was removed: preserved and visible, not
// silently deleted. Rebuilt only when definitions or values change,
// and a focused input keeps its typed text and caret across a
// rebuild caused by something else changing.
function renderFields(container, fields, page, tags) {
  if (!fields) return;
  const summary = fieldLabel(page);
  const signature = JSON.stringify([
    page.id, summary,
    (tags ?? []).map((tag) => [tag.id, tag.name, tag.fields ?? [],
      page.fieldValues?.[tag.id] ?? {}]),
  ]);
  if (fields.dataset.signature === signature) return;
  fields.dataset.signature = signature;
  const active = document.activeElement;
  const focused = active && fields.contains?.(active) && active.dataset?.fieldId
    ? {
      tagId: active.dataset.tagId, fieldId: active.dataset.fieldId,
      value: active.value, checked: active.checked,
      start: active.selectionStart ?? null,
    } : null;
  const nodes = [];
  if (summary) {
    const line = document.createElement('p');
    line.className = 'page-fields-summary';
    line.textContent = summary;
    nodes.push(line);
  }
  for (const tag of tags ?? []) {
    const bucket = page.fieldValues?.[tag.id] ?? {};
    const defined = new Set();
    for (const field of tag.fields ?? []) {
      defined.add(field.id);
      nodes.push(fieldInput(container, tag, field, bucket[field.id]));
    }
    for (const [fieldId, value] of Object.entries(bucket)) {
      if (defined.has(fieldId)) continue;
      const orphan = fieldInput(container, tag,
        { id: fieldId, name: 'saved value (field removed)', type: 'text' }, value);
      orphan.querySelector('input').disabled = true;
      nodes.push(orphan);
    }
  }
  fields.replaceChildren(...nodes);
  fields.hidden = !nodes.length;
  if (focused) {
    const input = [...fields.querySelectorAll('input')].find(
      (node) => node.dataset.tagId === focused.tagId
        && node.dataset.fieldId === focused.fieldId);
    if (input && !input.disabled) {
      input.value = focused.value;
      input.checked = focused.checked;
      input.focus();
      if (focused.start !== null && input.setSelectionRange) {
        try { input.setSelectionRange(focused.start, focused.start); } catch { /* date/number inputs */ }
      }
    }
  }
}

export function renderPageView(container, {
  page, tags, children = [], isTask = false,
  onBack, onOpenChild, onAddChild, onToggleDone, onFieldValue,
}) {
  if (!container) return;
  // The static controls are wired once and read the latest callbacks, so
  // opening another page never leaves a handler bound to the previous one.
  container.pageCallbacks = { onBack, onOpenChild, onAddChild, onToggleDone, onFieldValue };
  const title = container.querySelector('#page-title');
  const created = container.querySelector('#page-created');
  const tagRow = container.querySelector('#page-tags');
  const body = container.querySelector('#page-body');
  const back = container.querySelector('#page-back');
  const done = container.querySelector('#page-done');
  const fields = container.querySelector('#page-fields');
  const childList = container.querySelector('#page-children');
  const childForm = container.querySelector('#page-child-form');
  if (back) back.disabled = false;
  if (back && !back.dataset.painted) {
    back.dataset.painted = '1';
    back.append(createIcon('back'));
    back.addEventListener('click', () => container.pageCallbacks?.onBack?.());
  }
  // The title is edited in place; while it has focus the render never
  // rewrites it, so typing cannot lose the caret.
  if (document.activeElement !== title) {
    title.value = page.title || '';
  }
  title.placeholder = 'Untitled page';
  created.textContent = createdLabel(page.date ?? page.editedAt);
  created.hidden = !created.textContent;
  renderFields(container, fields, page, tags);
  if (done) {
    done.hidden = !isTask;
    done.disabled = !isTask;
    done.textContent = page.taskDone ? 'Reopen task' : 'Mark done';
    done.onclick = () => container.pageCallbacks?.onToggleDone?.(page.id);
  }
  tagRow.replaceChildren(...(tags ?? []).map((tag) => {
    const chip = document.createElement('span');
    chip.className = 'page-tag';
    chip.textContent = `#${String(tag.name).replace(/^#/, '')}`;
    if (tag.color) chip.dataset.tagColor = tag.color;
    return chip;
  }));
  tagRow.hidden = !(tags ?? []).length;
  if (document.activeElement !== body) body.textContent = pageBodyText(page);
  if (childList) {
    childList.replaceChildren(...children.map((child) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'page-child';
      button.dataset.childId = child.id;
      button.setAttribute('aria-label', `Open ${child.title || 'Untitled page'}`);
      const lead = document.createElement('span');
      lead.className = 'page-child-lead';
      lead.append(createIcon(child.icon || 'doc'));
      const name = document.createElement('span');
      name.className = 'page-child-name';
      name.textContent = child.title || 'Untitled page';
      button.append(lead, name);
      button.addEventListener('click',
        () => container.pageCallbacks?.onOpenChild?.(child.id));
      item.append(button);
      return item;
    }));
    childList.hidden = !children.length;
  }
  if (childForm && !childForm.dataset.wired) {
    childForm.dataset.wired = '1';
    childForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const field = childForm.querySelector('#page-child-new');
      if (field && container.pageCallbacks?.onAddChild?.(field.value)) {
        field.value = '';
      }
    });
  }
}
