// PIXIE ui/outline: right-side row metadata component.
// Tag pills plus date text and date/reminder/repeat status
// icons stay beside the arrow and selection circle. Active
// states are green in Theme; inactive states stay faint.
import { createRowTag } from './row-tag.mjs';

const ICONS = {
  date: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  reminder: ['M18 16v-5a6 6 0 1 0-12 0v5l-2 3h16z', 'M10 21a2 2 0 0 0 4 0'],
  repeat: ['M17 3l4 4-4 4', 'M21 7H8a4 4 0 0 0-4 4', 'M7 21l-4-4 4-4', 'M3 17h13a4 4 0 0 0 4-4'],
};

function statusIcon(name, active, label) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.classList.add('outline-meta-icon');
  svg.dataset.metaKind = name;
  svg.dataset.active = active ? 'true' : 'false';
  const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
  title.textContent = label;
  svg.append(title);
  for (const d of ICONS[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function dateLabel(row) {
  const value = row.reminderAt ?? row.date;
  if (!value) return '';
  const parsed = new Date(row.reminderAt ?? `${row.date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return String(value);
  const date = parsed.toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: '2-digit',
  });
  if (!row.reminderAt) return date;
  const time = parsed.toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit',
  });
  return `${date}, ${time}`;
}

export function createRowMeta(row) {
  const meta = document.createElement('span');
  meta.className = 'outline-row-meta';
  meta.append(...(row.tags ?? []).map(createRowTag));
  const label = dateLabel(row);
  if (label) {
    const date = document.createElement('span');
    date.className = 'outline-meta-date';
    date.textContent = label;
    meta.append(date);
  }
  if (row.date || row.reminderAt || row.repeat) {
    meta.append(
      statusIcon('date', Boolean(row.date || row.reminderAt),
        row.date || row.reminderAt ? 'Date set' : 'No date'),
      statusIcon('reminder', Boolean(row.reminderAt),
        row.reminderAt ? 'Reminder set' : 'No reminder'),
      statusIcon('repeat', Boolean(row.repeat),
        row.repeat ? `Repeat ${row.repeat}` : 'No repeat'),
    );
  }
  if (row.taskDone) {
    const done = document.createElement('span');
    done.className = 'outline-meta-date';
    done.textContent = 'Done';
    meta.append(done);
  }
  return meta;
}
