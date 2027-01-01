// PIXIE clock: the time picker the date panel opens, ported from Ultima's own
// (js/clock.js in Hshabaka/Ultima, read only). A big face, hour first and then
// minutes on the same face, with typed hour and minutes beside it and AM/PM.
// The face is built once per mode; while a finger drags, only the hand, the knob
// and the selection move, once per frame.
import { COPY } from '../copy.mjs';
import { el, svgNode } from '../dom.mjs';

function pad(n) { return (`0${n}`).slice(-2); }

export function openClock(box, t0, done) {
  // Only a real HH:MM seeds the clock; anything else falls back to 09:00.
  const m0 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t0 || '') || [0, '09', '00'];
  const h24 = +m0[1];
  const s = { h: (h24 % 12) || 12, m: +m0[2], pm: h24 >= 12, mode: 'h' };
  let finished = false;
  function finish(v) { if (finished) return; finished = true; done(v); }
  box.textContent = '';
  box.classList.add('tclk');

  const head = el('div', null);
  head.className = 'tc-head';
  const read = el('div', null);
  read.className = 'tc-read';
  const hb = el('input', null);
  hb.className = 'tc-h';
  const mb = el('input', null);
  mb.className = 'tc-m';
  hb.type = 'text';
  mb.type = 'text';
  hb.inputMode = 'numeric';
  mb.inputMode = 'numeric';
  hb.autocomplete = 'off';
  mb.autocomplete = 'off';
  hb.setAttribute('aria-label', COPY.date.clock.hour);
  mb.setAttribute('aria-label', COPY.date.clock.minutes);

  function commit(inp, kind) {
    const txt = inp.value.trim();
    const n = /^\d{1,2}$/.test(txt) ? +txt : NaN;
    const ok = kind === 'h' ? (n >= 1 && n <= 12) : (n >= 0 && n <= 59);
    inp.dataset.dirty = '';
    if (!ok) { inp.setAttribute('aria-invalid', 'true'); return false; }
    inp.removeAttribute('aria-invalid');
    if (kind === 'h') s.h = n; else s.m = n;
    paintDyn();
    return true;
  }
  function wire(inp, kind) {
    inp.addEventListener('focus', () => {
      if (s.mode !== kind) { s.mode = kind; paint(); }
      inp.select();
    });
    inp.addEventListener('input', () => { inp.dataset.dirty = '1'; inp.removeAttribute('aria-invalid'); });
    inp.addEventListener('change', () => { commit(inp, kind); });
    inp.addEventListener('blur', () => { if (inp.dataset.dirty) commit(inp, kind); });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (commit(inp, kind)) inp.blur(); return; }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const d = e.key === 'ArrowUp' ? 1 : -1;
      if (kind === 'h') s.h = (((s.h - 1 + d) + 12) % 12) + 1;
      else s.m = (s.m + d + 60) % 60;
      inp.dataset.dirty = '';
      inp.removeAttribute('aria-invalid');
      paintDyn();
      inp.select();
    });
  }
  wire(hb, 'h');
  wire(mb, 'm');
  read.append(hb, el('span', null, ':'), mb);
  const ap = el('div', null);
  ap.className = 'tc-ap';
  const am = el('button', COPY.date.clock.am);
  const pm = el('button', COPY.date.clock.pm);
  am.type = 'button';
  pm.type = 'button';
  am.onclick = () => { s.pm = false; paintDyn(); };
  pm.onclick = () => { s.pm = true; paintDyn(); };
  ap.append(am, pm);
  head.append(read, ap);
  box.append(head);

  const face = svgNode('svg', { viewBox: '0 0 300 300', role: 'img' });
  face.classList.add('tc-face');
  const gStat = svgNode('g', {});
  const gDyn = svgNode('g', {});
  const gNum = svgNode('g', {});
  face.append(gStat, gDyn, gNum);
  box.append(face);

  const foot = el('div', null);
  foot.className = 'tc-foot';
  const cancel = el('button', COPY.date.clock.cancel);
  cancel.className = 'dclear';
  const ok = el('button', COPY.date.clock.ok);
  ok.className = 'ddone';
  cancel.type = 'button';
  ok.type = 'button';
  cancel.onclick = () => finish(null);
  ok.onclick = () => {
    if (hb.dataset.dirty || hb.getAttribute('aria-invalid')) {
      if (!commit(hb, 'h')) { hb.focus(); hb.select(); return; }
    }
    if (mb.dataset.dirty || mb.getAttribute('aria-invalid')) {
      if (!commit(mb, 'm')) { mb.focus(); mb.select(); return; }
    }
    finish(`${pad((s.h % 12) + (s.pm ? 12 : 0))}:${pad(s.m)}`);
  };
  foot.append(cancel, ok);
  box.append(foot);

  function pos(deg, r) {
    const a = (deg * Math.PI) / 180;
    return [150 + (r * Math.sin(a)), 150 - (r * Math.cos(a))];
  }

  const hand = svgNode('line', { x1: 150, y1: 150, x2: 150, y2: 46 });
  hand.classList.add('tc-hand');
  const dot = svgNode('circle', { cx: 150, cy: 150, r: 5 });
  dot.classList.add('tc-dot');
  const knob = svgNode('circle', { cx: 150, cy: 46, r: 21 });
  knob.classList.add('tc-knob');
  gDyn.append(hand, dot, knob);
  let nums = [];

  function paintStat() {
    gStat.textContent = '';
    gNum.textContent = '';
    nums = [];
    const bg = svgNode('circle', { cx: 150, cy: 150, r: 148 });
    bg.classList.add('tc-bg');
    gStat.append(bg);
    if (s.mode === 'm') {
      for (let i = 0; i < 60; i += 1) {
        const p = pos(i * 6, i % 5 ? 140 : 132);
        const q = pos(i * 6, 146);
        const tick = svgNode('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1] });
        tick.classList.add('tc-tk');
        if (i % 5) tick.classList.add('five');
        gStat.append(tick);
      }
    }
    for (let i = 0; i < 12; i += 1) {
      const p = pos(i * 30, 104);
      const t = svgNode('text', { x: p[0], y: p[1] }, s.mode === 'h' ? String(i || 12) : pad(i * 5));
      t.classList.add('tc-n');
      gNum.append(t);
      nums.push(t);
    }
  }

  function paintDyn() {
    if (!hb.dataset.dirty && !hb.getAttribute('aria-invalid')) hb.value = String(s.h);
    if (!mb.dataset.dirty && !mb.getAttribute('aria-invalid')) mb.value = pad(s.m);
    hb.classList.toggle('on', s.mode === 'h');
    mb.classList.toggle('on', s.mode === 'm');
    am.classList.toggle('on', !s.pm);
    pm.classList.toggle('on', s.pm);
    am.setAttribute('aria-pressed', s.pm ? 'false' : 'true');
    pm.setAttribute('aria-pressed', s.pm ? 'true' : 'false');
    const deg = s.mode === 'h' ? (s.h % 12) * 30 : s.m * 6;
    const hp = pos(deg, 104);
    hand.setAttribute('x2', hp[0]);
    hand.setAttribute('y2', hp[1]);
    knob.setAttribute('cx', hp[0]);
    knob.setAttribute('cy', hp[1]);
    for (let i = 0; i < 12; i += 1) {
      const on = s.mode === 'h' ? ((i || 12) === s.h) : (i * 5 === s.m);
      nums[i].setAttribute('class', `tc-n${on ? ' sel' : ''}`);
    }
  }

  function paint() { paintStat(); paintDyn(); }

  // Click or drag on the face: the hour snaps to the nearest hour and the face
  // turns to minutes; minutes snap to the nearest minute.
  let down = false;
  let raf = 0;
  let rect = null;
  function pick(e, last) {
    if (!rect) rect = face.getBoundingClientRect();
    const dx = e.clientX - (rect.left + (rect.width / 2));
    const dy = e.clientY - (rect.top + (rect.height / 2));
    const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    if (s.mode === 'h') s.h = Math.round(deg / 30) % 12 || 12;
    else s.m = Math.round(deg / 6) % 60;
    if (last && s.mode === 'h') {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      s.mode = 'm';
      paint();
      return;
    }
    if (last) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      paintDyn();
    } else if (!raf) {
      raf = requestAnimationFrame(() => { raf = 0; paintDyn(); });
    }
  }
  face.addEventListener('pointerdown', (e) => {
    down = true;
    rect = face.getBoundingClientRect();
    try { face.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    pick(e, false);
  });
  face.addEventListener('pointermove', (e) => { if (down) pick(e, false); });
  face.addEventListener('pointerup', (e) => {
    if (!down) return;
    down = false;
    pick(e, true);
    rect = null;
  });
  face.addEventListener('pointercancel', () => { down = false; rect = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } });
  paint();
}
