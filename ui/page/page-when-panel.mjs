// PIXIE shell/page-when-panel: the page's own day, hour, reminder and repeat,
// opened from the rail's Time button (his note of 31 Dec, fourth round
// addition: editing happens inside the page now, so the panel stands over the
// page itself instead of over a sheet that held every field at once).
//
// It writes as he answers rather than on a Save: the day he taps, the hour he
// sets, the reminder and the repeat all go into the page at once, and the page
// under the panel is rebuilt from what he gave it when the panel closes. A page
// that has no date yet opens the panel on today's month with nothing chosen.
import { closeDatepick, openDatepick, isOpen as whenOpen } from './datepick.mjs';
import {
  REMINDER_OFF, REMINDER_ON, clockOf, dayKey, remindKeyOf, reminderAtFor,
  repeatToUltima, ultimaToRepeat,
} from '../../features/pages/page-when.mjs';

export function openWhenPanel(ctx, id, anchor) {
  if (whenOpen()) { closeDatepick(); return; }
  const page = ctx.state.pages.find((one) => one.id === id && !one.deleted);
  if (!page) return;
  const stamp = page.date ? String(page.date) : '';
  const at = stamp ? new Date(stamp) : null;
  const picked = {
    d: at && !Number.isNaN(at.getTime()) ? dayKey(at) : '',
    t: clockOf(stamp),
    rem: remindKeyOf(page) !== REMINDER_OFF,
    rep: repeatToUltima(page.repeat),
  };
  // One answer, written the moment he gives it: the day alone when he set no
  // hour, and the reminder at that same moment when it is on.
  function write() {
    const date = picked.d
      ? (picked.t ? new Date(`${picked.d}T${picked.t}:00`).toISOString() : picked.d)
      : null;
    ctx.state.pages = ctx.state.pages.map((one) => (one.id === id
      ? {
        ...one,
        date,
        reminderAt: reminderAtFor(date, picked.rem ? REMINDER_ON : REMINDER_OFF),
        repeat: picked.rep ? ultimaToRepeat(picked.rep) : null,
      }
      : one));
    ctx.draw();
  }
  openDatepick(anchor, picked, write, () => ctx.refreshPage?.(id));
}
