// PIXIE ui/outline: right-side row metadata component.
// Tag pills plus date text and date/reminder/repeat status
// icons stay beside the arrow and selection circle. Active
// states are green in Theme; inactive states stay faint.
import { createRowTag } from './row-tag.mjs';
import { createIcon } from '../icons.mjs';

function statusIcon(name, active, label) {
  const svg = createIcon(name, { className: 'outline-meta-icon', label });
  svg.dataset.metaKind = name;
  svg.dataset.active = active ? 'true' : 'false';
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

// The status block: date, its icons and the done mark. The tags ride
// on the title line instead, so a row reads title, tag, date.
export function createRowStatus(row) {
  const meta = document.createElement('span');
  meta.className = 'outline-row-meta';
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

export function createRowTags(row) {
  return (row.tags ?? []).map(createRowTag);
}

export function createRowMeta(row) {
  const meta = createRowStatus(row);
  meta.prepend(...createRowTags(row));
  return meta;
}
