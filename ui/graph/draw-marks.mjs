// PIXIE ui/graph/draw-marks: the marks a dot wears, including the ring
// The marks a dot can wear, drawn on the canvas and decided nowhere else: the
// ring of tag colours around a page, and the clock, bell and repeat that say what
// a page does. Sizes are read off the mark, so a mark follows the zoom and a dot
// in the hand exactly as the dot does.
import { ICON_PATHS } from '../icons.mjs';

// How far the tag ring sits from the dot: a mark has to clear it too.
export const CHIP_OFFSET = 4.5;

// The ring a page wears for its tags: one arc per tag, evenly spread, with a
// small gap between them so two colours never read as one.
const CHIP_GAP = 0.3;
const CHIP_WIDTH = 2.2;


function drawChips(ctx, {
  x, y, radius, chips, colors, alpha,
}) {
  const count = chips.length;
  const span = (Math.PI * 2) / count;
  const gap = count > 1 ? CHIP_GAP : 0;
  ctx.save();
  ctx.lineWidth = CHIP_WIDTH;
  ctx.globalAlpha = alpha;
  chips.forEach((chip, index) => {
    const start = (-Math.PI / 2) + (index * span) + (gap / 2);
    const end = (-Math.PI / 2) + ((index + 1) * span) - (gap / 2);
    ctx.beginPath();
    ctx.arc(x, y, radius, start, end);
    ctx.strokeStyle = colors[chip.colorToken] ?? colors.text;
    ctx.stroke();
  });
  ctx.restore();
}

// Note 60: a page that carries a time, a reminder or a repeat says so on its own
// mark. Around a dot the small icons sit in its lower half - below its middle,
// never on it - and inside a count circle they sit under its count, where the
// circle has room for them. Sizes are read off the mark, so they follow the zoom
// and a dot in the hand exactly as the dot does, and they are never smaller than
// a phone can read.
const MARK_ARC = {
  1: [115], 2: [80, 150], 3: [80, 115, 150], 4: [70, 100, 130, 160],
};
function markLayout(names, radius, isCount, task = null) {
  // The task box stands in the same row as the marks, at its end: a page says
  // what it is, then what is left to do on it.
  const list = [...(names ?? []), ...(task ? ['task'] : [])];
  if (!list.length) return [];
  const items = [];
  // The box is the box: a square a little smaller than a glyph of its row, and it
  // knows when it stands inside a count circle, whose own label carries the count.
  const boxed = (item) => (item.name === 'task' ? { ...item, size: item.size * 0.88, inCount: isCount } : item);
  if (isCount) {
    const size = Math.max(11, Math.min(18, radius * 0.28));
    const gap = size * 0.35;
    const total = (list.length * size) + ((list.length - 1) * gap);
    const y = radius * 0.52;
    list.forEach((name, index) => {
      items.push({ name, size, x: (-total / 2) + (size / 2) + (index * (size + gap)), y, task });
    });
    return items.map(boxed);
  }
  const size = Math.max(9, Math.min(13, radius * 1.1));
  // The distance clears the tag ring a page wears as well as the dot itself, so
  // a mark never lands on the chips and never touches the dot.
  const gap = 3;
  const distance = radius + CHIP_OFFSET + gap + (size / 2);
  const angles = MARK_ARC[list.length] ?? MARK_ARC[3];
  list.forEach((name, index) => {
    const angle = (angles[index] * Math.PI) / 180;
    items.push({
      name,
      size,
      x: distance * Math.cos(angle),
      y: distance * Math.sin(angle),
      task,
    });
  });
  return items.map(boxed);
}

// The mark's meaning and the icon registry's name for it: a page carries a
// clock, a bell or a repeat, and the registry draws them as date, reminder and
// repeat.
const MARK_ICON = { clock: 'date', bell: 'reminder', repeat: 'repeat' };

// The task box, drawn as the box it is: a square in the row of marks, never a
// glyph. Red while the work is open, the green edge when part of what a page holds
// is done, the check's quiet green when it is all done. No tick goes inside it.
// The four states are Theme's, read once from the same tokens the stylesheet
// uses, so a colour change never has to be made twice.
function tokenColour(name, fallback) {
  if (typeof getComputedStyle !== 'function') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}
const boxColours = () => ({
  red: tokenColour('--pixie-task-open', 'currentColor'),
  part: tokenColour('--pixie-task-part', 'currentColor'),
  fullEdge: tokenColour('--pixie-task-done-edge', 'currentColor'),
  fullIn: tokenColour('--pixie-task-done-fill', 'currentColor'),
});

function drawTaskMark(ctx, item, x, y, alpha, colours) {
  const size = item.size;
  const half = size / 2;
  // Inside a count circle the dot already writes "Pages | n" on the mark's row,
  // so the task mark and its count step down one row to stand clear of it.
  const drop = item.inCount ? size * 0.95 : 0;
  const left = x + item.x - half;
  const top = y + item.y - half + drop;
  const task = item.task;
  const all = task.all ?? 0;
  const done = task.done === true || (task.kind === 'holds' && all > 0 && task.done === all);
  const part = task.kind === 'holds' && task.done > 0 && task.done < all;
  // The mark is a ring, the circle the dots and the count circles already wear
  // (his note of 1 Jan, after the six shapes in the mockup).
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x + item.x, y + item.y + drop, half, 0, Math.PI * 2);
  if (done) {
    ctx.fillStyle = colours.fullIn;
    ctx.fill();
  }
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = done ? colours.fullEdge : (part ? colours.part : colours.red);
  ctx.stroke();
  // The count, tight to the box, and only where there is no count of its own: a
  // count circle already says how many pages it holds.
  // A count circle says how many pages it holds; it does not say how many of the
  // task pages under it are done, and that is the count he reads (his note of
  // 1 Jan). So the tasks stand beside the mark on every dot, counted or not.
  if (task.kind === 'holds' && all > 1) {
    // The count sits on the side away from the dot, so it never lands on the dot's
    // own ring, and it is drawn a shade stronger than the mark it belongs to: at
    // this size the faint grey the rows use would vanish on the picture.
    const outward = item.x < 0;
    ctx.globalAlpha = Math.min(1, alpha * 1.5);
    ctx.fillStyle = 'rgba(150, 160, 190, 0.92)';
    ctx.font = `${Math.max(9, Math.round(size * 0.8))}px system-ui, sans-serif`;
    ctx.textAlign = outward ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${task.done}/${all}`, outward ? left - 2 : left + size + 2, y + item.y + drop);
  }
  ctx.restore();
}

function drawMarks(ctx, items, x, y, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const item of items) {
    if (item.name === 'task' && item.task) {
      drawTaskMark(ctx, item, x, y, alpha, boxColours());
      continue;
    }
    const paths = ICON_PATHS[MARK_ICON[item.name] ?? item.name];
    if (!paths) continue;
    ctx.save();
    ctx.translate((x + item.x) - (item.size / 2), (y + item.y) - (item.size / 2));
    ctx.scale(item.size / 24, item.size / 24);
    ctx.lineWidth = 2;
    for (const path of paths) ctx.stroke(new Path2D(path));
    ctx.restore();
  }
  ctx.restore();
}

export { drawChips, markLayout, drawMarks };
