// PIXIE ui/tags: the one place a field type becomes words and a
// control shape. Types are defined in core; their labels, input
// kinds and icons are UI decisions kept here once, so a new type is
// one core rule plus one row here and nothing else changes.
import { createIcon } from '../icons.mjs';

export const FIELD_TYPE_VIEW = Object.freeze({
  text: { label: 'Text', icon: 'tag', control: 'text' },
  number: { label: 'Number', icon: 'advanced', control: 'number' },
  date: { label: 'Date', icon: 'date', control: 'date' },
  options: { label: 'Options', icon: 'up', control: 'options' },
  checkbox: { label: 'Checkbox', icon: 'check', control: 'checkbox' },
  link: { label: 'Link to page', icon: 'move', control: 'text' },
  url: { label: 'URL', icon: 'advanced', control: 'url' },
  file: { label: 'File', icon: 'briefcase', control: 'text' },
  onedrive: { label: 'OneDrive link', icon: 'sync', control: 'text' },
  dropbox: { label: 'Dropbox link', icon: 'sync', control: 'text' },
});

export function fieldTypeView(type) {
  return FIELD_TYPE_VIEW[type] ?? { label: String(type ?? ''), icon: 'tag', control: 'text' };
}

export function fieldTypeLabel(type) {
  return fieldTypeView(type).label;
}

export function fieldTypeIcon(type, label = '') {
  return createIcon(fieldTypeView(type).icon, { className: 'field-type-icon', label });
}

export function fieldTypeOptions() {
  return Object.entries(FIELD_TYPE_VIEW).map(([value, view]) => ({ value, label: view.label }));
}
