// PIXIE ui/graph/graph-surface: the canvas itself — its pixel size, its 2D
// context at device resolution, and one repaint from the current state.
import { drawFrame } from './graph-draw.mjs';

export function surface(canvas) {
  const ctx = canvas.getContext('2d');
  const ratio = () => Math.min(2, window.devicePixelRatio || 1);
  function size() {
    const box = canvas.getBoundingClientRect();
    const scale = ratio();
    const width = Math.max(1, Math.round(box.width * scale));
    const height = Math.max(1, Math.round(box.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    return box;
  }
  function paint({ nodes, edges, positions, view, colors, focusId, selectedId, hidden }) {
    const box = size();
    drawFrame(ctx, {
      nodes, edges, positions, view, colors, focusId, selectedId,
      width: box.width, height: box.height, hidden,
    });
  }
  return { size, paint };
}
