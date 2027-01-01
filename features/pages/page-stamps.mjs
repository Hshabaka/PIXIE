// PIXIE features/pages/page-stamps: when a line was added or last changed.
//
// A page keeps one stamp per line, beside the lines themselves and in the same
// order (core/page.mjs holds the shape). The stamp is what the small grey line
// above an edited line reads, so it is written the way the app he pointed at
// writes it: the weekday, the day, the hour and the minute.
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Thu, Dec 31 11:13 PM" - read in his own time, which is the time he typed it.
export function stampWords(iso) {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const hours = at.getHours();
  const suffix = hours < 12 ? 'AM' : 'PM';
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const minute = String(at.getMinutes()).padStart(2, '0');
  return `${WEEKDAY[at.getDay()]}, ${MONTH[at.getMonth()]} ${at.getDate()} ${hour}:${minute} ${suffix}`;
}
