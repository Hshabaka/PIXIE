// PIXIE ui/nav/sidebar-drag: long-press drag for sidebar rows.
// Long press picks a row up; moving it over another row shows where it will
// land: on a folder to move the page in, between rows to set its order, on
// Home to take it back out. A press that moves before the hold elapses is a
// scroll, and the click that follows a drop is swallowed so the drop does not
// also change the scope.
const HOLD_MS = 400;
export function enableSidebarDrag(container, handlers) {
  let timer = null;
  let dragged = null;
  let startX = 0;
  let startY = 0;
  const clearMarks = () => {
    for (const node of container.querySelectorAll(
      '.is-dragging, .is-drop-target, .is-insert-before, .is-insert-after',
    )) node.classList.remove('is-dragging', 'is-drop-target', 'is-insert-before', 'is-insert-after');
  };
  const stop = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    clearMarks();
    dragged = null;
  };
  const targetAt = (x, y) => {
    const node = document.elementFromPoint(x, y);
    const row = node?.closest?.('.sb-row');
    if (!row || !container.contains(row)) return null;
    const box = row.getBoundingClientRect();
    return { row, before: y < box.top + box.height / 2 };
  };
  function onMove(event) {
    if (!dragged) return;
    clearMarks();
    dragged.classList.add('is-dragging');
    const hit = targetAt(event.clientX, event.clientY);
    if (!hit || hit.row.dataset.scope === dragged.dataset.scope) return;
    if (hit.row.dataset.kind === 'folder' || hit.row.dataset.kind === 'home') {
      hit.row.classList.add('is-drop-target');
    } else if (hit.before) {
      hit.row.classList.add('is-insert-before');
    } else {
      hit.row.classList.add('is-insert-after');
    }
  }
  function onUp(event) {
    const from = dragged?.dataset.scope ?? null;
    const hit = dragged ? targetAt(event.clientX, event.clientY) : null;
    const target = hit && hit.row.dataset.scope !== from
      ? { scope: hit.row.dataset.scope, kind: hit.row.dataset.kind, before: hit.before }
      : null;
    const moved = Boolean(dragged);
    stop();
    if (!moved) return;
    container.addEventListener('click', (click) => {
      click.stopPropagation();
      click.preventDefault();
    }, { capture: true, once: true });
    if (target) handlers.onDragEnd(from, target);
  }
  container.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const row = event.target.closest?.('.sb-row');
    if (!row || !container.contains(row) || event.target.closest('.sb-dots')) return;
    startX = event.clientX;
    startY = event.clientY;
    timer = setTimeout(() => {
      timer = null;
      dragged = row;
      row.classList.add('is-dragging');
    }, HOLD_MS);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  container.addEventListener('pointermove', (event) => {
    if (!timer) return;
    if (Math.abs(event.clientX - startX) > 8 || Math.abs(event.clientY - startY) > 8) {
      clearTimeout(timer);
      timer = null;
    }
  });
}
