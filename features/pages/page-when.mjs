// PIXIE features/pages/page-when: what a page says about when it is, as plain
// values. A page holds one date (an instant, or a bare day when it has no
// hour), one reminder written as the moment it fires, and one repeat written as
// a short token - "1 week", "3 days" - because that is the shape the page
// record keeps. Everything here reads and writes those three fields; the panel
// that shows them is ui/datepick.mjs, which keeps a repeat as "1:week".

// A reminder is on or off (note: offsets were dropped in generation 81). On, it
// fires at the page's own date and time; the page keeps that moment in
// reminderAt, so nothing here has to work out a gap.
export const REMINDER_ON = 'at';
export const REMINDER_OFF = 'none';

// A day as the date input and the picker both write it: the local day, so the
// number on the calendar is the number he tapped.
export function dayKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

// The hour a stored date carries, as the picker's own 'HH:MM'. A day with no hour
// has none, so the picker opens with its Time toggle off.
export function clockOf(stamp) {
  if (!stamp || !/T\d{2}:\d{2}/.test(stamp)) return '';
  const at = new Date(stamp);
  if (Number.isNaN(at.getTime())) return '';
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

function repeatParts(repeat) {
  const match = /^(\d+)\s+(day|week|month|year)s?$/.exec(String(repeat ?? '').trim());
  if (!match) return null;
  return { every: Math.max(1, Number(match[1])), unit: `${match[2]}s` };
}

function repeatToken(every, unit) {
  const count = Math.max(1, Number(every) || 1);
  const one = String(unit ?? 'weeks').replace(/s$/, '');
  return `${count} ${count === 1 ? one : `${one}s`}`;
}

// Ultima's picker keeps a repeat as '1:week'; the page keeps '1 week'.
export function repeatToUltima(repeat) {
  const parts = repeatParts(repeat);
  return parts ? `${parts.every}:${parts.unit.replace(/s$/, '')}` : '';
}

export function ultimaToRepeat(rep) {
  const match = /^(\d+):(day|week|month|year)$/.exec(String(rep ?? ''));
  return match ? repeatToken(Number(match[1]), `${match[2]}s`) : null;
}

function repeatLabel(repeat, when) {
  const parts = repeatParts(repeat);
  if (!parts) return when.repeats;
  return when.every(parts.every, parts.every === 1 ? parts.unit.replace(/s$/, '') : parts.unit);
}

// Whether a page's reminder stands, read back off the page.
export function remindKeyOf(page) {
  const at = page?.reminderAt ? new Date(page.reminderAt) : null;
  return at && !Number.isNaN(at.getTime()) ? REMINDER_ON : REMINDER_OFF;
}

// What a reminder writes: the page's own moment, or nothing at all.
export function reminderAtFor(date, key) {
  if (!date || key !== REMINDER_ON) return null;
  return new Date(date).toISOString();
}

// The reminder said in words: it fires when the page is due.
function reminderLabel(page, when) {
  return remindKeyOf(page) === REMINDER_ON ? when.reminder : null;
}

// The three things a page says about when it is, each on its own: the page's
// own head wears them one at a time.
export function whenParts(page, when) {
  const date = page?.date ? new Date(page.date) : null;
  let day = '';
  let time = '';
  if (date && !Number.isNaN(date.getTime())) {
    day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    // The hour is its own part: the page shows the day in words and the time as
    // its own mark (his note of 31 Dec).
    if (/T\d{2}:\d{2}/.test(String(page.date))) {
      time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    }
  }
  return {
    day,
    time,
    reminder: reminderLabel(page, when) ?? '',
    repeat: page?.repeat ? repeatLabel(page.repeat, when) : '',
  };
}
