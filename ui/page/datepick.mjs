// PIXIE date picker: the panel a page's When opens. Ported from Ultima's own
// picker (js/datepick.js in Hshabaka/Ultima, read only), so the shape, the view
// and the way it behaves are Ultima's: a month grid, the three toggles, the time
// row, the note under them, and Clear date / Done. PIXIE's icons and colours are
// used in place of Ultima's, and the clock is Ultima's own face (./clock.mjs).
import { COPY, MARKS } from '../copy.mjs';
import { el } from '../dom.mjs';
import { createIcon } from '../icons.mjs';
import { openClock } from './clock.mjs';

const ICONS = { clock: 'date', bell: 'reminder', repeat: 'repeat' };

function pad(n) { return (`0${n}`).slice(-2); }
function iso(y, m, d) {
  const x = new Date(y, m, d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
function todayIso() {
  const now = new Date();
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}
// '22:05' -> '10:05 PM'. Anything else comes back as-is.
function timeText(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(t || '');
  if (!m) return t || '';
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? COPY.date.picker.pm : COPY.date.picker.am}`;
}

let cur = null;

export function closeDatepick() {
  if (!cur) return;
  const c = cur;
  cur = null;
  document.removeEventListener('mousedown', c.away, true);
  window.removeEventListener('resize', c.place);
  if (window.visualViewport) {
    window.visualViewport.removeEventListener('resize', c.place);
    window.visualViewport.removeEventListener('scroll', c.place);
  }
  c.box.remove();
  c.back?.remove();
  if (c.onClose) c.onClose();
}

export function isOpen() { return Boolean(cur); }

// state = { d: 'YYYY-MM-DD' | '', t: 'HH:MM' | '', rem: bool, rep: 'N:unit' | '' }
export function openDatepick(anchor, state, onChange, onClose) {
  closeDatepick();
  const box = el('div', null);
  box.className = 'dpanel';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', COPY.date.picker.label);
  const mob = window.innerWidth < 600;
  if (mob) box.classList.add('dmob');
  const T0 = todayIso();
  const base = /^\d{4}-\d{2}-\d{2}$/.test(state.d) ? state.d : T0;
  let vy = +base.slice(0, 4);
  let vm = +base.slice(5, 7) - 1;

  // A change from a panel that is already closed (or replaced) must never save.
  function changed() {
    if (!cur || cur.box !== box) return;
    onChange();
  }

  function toggle(name, icon, on, fn) {
    const b = el('button');
    b.className = 'dtg';
    if (on) b.classList.add('on');
    b.type = 'button';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.append(createIcon(ICONS[icon]));
    b.append(el('span', name));
    b.addEventListener('click', fn);
    return b;
  }
  function row(icon, content) {
    const r = el('div', null);
  r.className = 'drow';
    r.append(createIcon(ICONS[icon]));
    r.append(content);
    return r;
  }

  function draw() {
    box.textContent = '';
    const hd = el('div', null);
  hd.className = 'dmh';
    const pv = el('button', MARKS.previous);
  pv.className = 'dnav';
    pv.type = 'button';
    pv.setAttribute('aria-label', COPY.date.picker.previous);
    const nx = el('button', MARKS.next);
  nx.className = 'dnav';
    nx.type = 'button';
    nx.setAttribute('aria-label', COPY.date.picker.next);
    pv.addEventListener('click', () => { vm -= 1; if (vm < 0) { vm = 11; vy -= 1; } draw(); });
    nx.addEventListener('click', () => { vm += 1; if (vm > 11) { vm = 0; vy += 1; } draw(); });
    hd.append(pv, el('span', `${COPY.date.months[vm]} ${String(vy).slice(2)}`), nx);
    box.append(hd);

    const wk = el('div', null);
  wk.className = 'dwk';
    for (const name of COPY.date.weekdays) wk.append(el('div', name));
    box.append(wk);

    const gr = el('div', null);
  gr.className = 'dgr';
    const lead = (new Date(vy, vm, 1).getDay() + 6) % 7;
    const days = new Date(vy, vm + 1, 0).getDate();
    const cells = Math.ceil((lead + days) / 7) * 7;
    for (let c = 0; c < cells; c += 1) {
      const key = iso(vy, vm, 1 - lead + c);
      const dn = +key.slice(8, 10);
      const inM = key.slice(0, 7) === `${vy}-${pad(vm + 1)}`;
      const b = el('button', String(dn));
      b.className = 'dday';
      if (!inM) b.classList.add('dout');
      if (key === T0) b.classList.add('dtoday');
      if (key === state.d) b.classList.add('dsel');
      b.type = 'button';
      b.setAttribute('aria-label', key);
      b.addEventListener('click', () => {
        state.d = key;
        vy = +key.slice(0, 4);
        vm = +key.slice(5, 7) - 1;
        changed();
        draw();
      });
      gr.append(b);
    }
    box.append(gr);

    const strip = el('div', null);
  strip.className = 'dstrip';
    strip.append(toggle(COPY.date.picker.time, 'clock', Boolean(state.t), () => {
      state.t = state.t ? '' : '09:00';
      changed();
      draw();
    }));
    strip.append(toggle(COPY.date.picker.reminder, 'bell', Boolean(state.rem), () => {
      state.rem = !state.rem;
      changed();
      draw();
    }));
    strip.append(toggle(COPY.date.picker.repeat, 'repeat', Boolean(state.rep), () => {
      state.rep = state.rep ? '' : '1:week';
      changed();
      draw();
    }));
    box.append(strip);

    if (state.t) {
      // Ultima hands a phone the browser's own time field and only a wide screen
      // gets the clock face. He asked for the clock on both, so the clock opens
      // wherever the panel does; the typed hour and minutes are still there in it.
      const ti = el('button', timeText(state.t));
  ti.className = 'dbx dtime';
      ti.type = 'button';
      ti.addEventListener('click', () => {
        openClock(box, state.t, (v) => {
          if (!cur || cur.box !== box) return;
          box.classList.remove('tclk');
          if (v) { state.t = v; changed(); }
          draw();
        });
        place();
      });
      ti.setAttribute('aria-label', COPY.date.picker.time);
      box.append(row('clock', ti));
    }
    if (state.rep) {
      const m0 = /^(\d+):(day|week|month|year)$/.exec(state.rep) || [0, '1', 'week'];
      const cr = el('div', null);
  cr.className = 'dcus';
      const ni = el('input', null);
  ni.className = 'dnum';
      ni.type = 'number';
      ni.min = '1';
      ni.max = '999';
      ni.value = m0[1];
      ni.setAttribute('aria-label', COPY.date.picker.number);
      const us = el('select', null);
  us.className = 'dunit';
      us.setAttribute('aria-label', COPY.date.picker.unit);
      for (const [value, plural] of COPY.date.units) {
        const o = el('option', plural);
        o.value = value;
        us.append(o);
      }
      us.value = m0[2];
      // A count of one takes the unit's own name, not its plural: the row reads
      // "Every 1 week", the way the page says it back (his note of 1 Jan).
      const readUnits = () => {
        const many = (parseInt(ni.value, 10) || 1) > 1;
        for (const [value, plural] of COPY.date.units) {
          const option = us.querySelector(`option[value="${value}"]`);
          if (option) option.textContent = many ? plural : value;
        }
      };
      const setRep = () => {
        state.rep = `${Math.max(1, Math.min(999, parseInt(ni.value, 10) || 1))}:${us.value}`;
        changed();
      };
      ni.addEventListener('change', setRep);
      // Typing a count changes the unit's word as he types it, so the row always
      // reads as one sentence.
      ni.addEventListener('input', readUnits);
      us.addEventListener('change', setRep);
      readUnits();
      cr.append(el('span', COPY.date.picker.every), ni, us);
      box.append(row('repeat', cr));
    }

    const foot = el('div', null);
  foot.className = 'dfoot';
    const clr = el('button', COPY.date.picker.clear);
  clr.className = 'dclear';
    clr.type = 'button';
    clr.addEventListener('click', () => {
      if (!cur || cur.box !== box) return;
      state.d = '';
      state.t = '';
      state.rem = false;
      state.rep = '';
      changed();
      closeDatepick();
    });
    const done = el('button', COPY.date.picker.done);
  done.className = 'ddone';
    done.type = 'button';
    done.addEventListener('click', () => { if (cur && cur.box === box) closeDatepick(); });
    foot.append(clr, done);
    box.append(foot);
    place();
  }

  // Fit the whole panel inside the part of the screen that is visible, standing
  // in the middle of it; taller than the screen means it scrolls with its Done
  // footer stuck to the bottom.
  function place() {
    const Z = parseFloat(document.documentElement.style.zoom) || 1;
    const vv = window.visualViewport;
    const vl = (vv ? vv.offsetLeft : 0) / Z;
    const vt = (vv ? vv.offsetTop : 0) / Z;
    const vw = (vv ? vv.width : window.innerWidth) / Z;
    const vh = (vv ? vv.height : window.innerHeight) / Z;
    const m = 10;
    // His note of 1 Jan: the calendar's columns were wider than they needed to be,
    // and the clock's face left a band of empty panel on its right. The panel is a
    // size narrower, and the clock's narrower again, because a face is all it holds.
    const clock = box.classList.contains('tclk');
    const wanted = clock ? (mob ? 250 : 268) : (mob ? 300 : 336);
    const w = Math.min(wanted, Math.max(160, vw - (2 * m)));
    box.style.transform = 'none';
    box.style.width = `${w}px`;
    box.style.maxHeight = 'none';
    box.style.left = `${vl + m}px`;
    box.style.top = `${vt + m}px`;
    // The whole panel fits or it scrolls; a pixel of rounding must not put a
    // scrollbar on a panel that fits.
    const natural = Math.max(box.getBoundingClientRect().height, box.scrollHeight) / Z;
    const h = Math.min(natural, Math.max(120, vh - (2 * m)));
    box.style.maxHeight = `${h}px`;
    box.style.overflowY = box.scrollHeight > h + 1 ? 'auto' : 'hidden';
    // His note of 1 Jan: the day and the clock stand in the middle of the screen
    // wherever they were asked for, never beside the button that asked - a panel
    // in a corner is a panel he has to go and find. The clock opens in this same
    // box, so the face is centred too.
    const left = vl + Math.max(m, (vw - w) / 2);
    const top = vt + Math.max(m, (vh - h) / 2);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  }

  let back = null;
  if (mob) {
    back = el('div', null, 'dback');
    document.body.append(back);
  }
  document.body.append(box);
  cur = {
    back,
    box,
    anchor,
    onClose,
    place,
    away: (e) => { if (!box.contains(e.target) && (mob || !anchor.contains(e.target))) closeDatepick(); },
  };
  document.addEventListener('mousedown', cur.away, true);
  window.addEventListener('resize', place);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', place);
    window.visualViewport.addEventListener('scroll', place);
  }
  draw();
  // Standing in the middle means knowing its own height, and a panel measured
  // before it was in the page has not been laid out yet: the first place() only
  // guesses. Now that it is drawn, it is placed on its real size.
  place();
}
