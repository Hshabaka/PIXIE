// PIXIE ui/settings: Deleted pages list component.
// Rendering only: rows and actions arrive from ui/app, which
// owns restore/final-delete wiring. Appearance is Theme classes.
export function renderDeletedPages(container, rows, {
  busy = false, signedIn = false, onRestore, onFinalDelete,
} = {}) {
  const signature = JSON.stringify([rows, busy, signedIn]);
  if (container.dataset.deletedSignature === signature && container.childElementCount) return;
  container.dataset.deletedSignature = signature;
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'deleted-empty';
    empty.textContent = 'No deleted pages. Pages deleted from a row edit bar land here until restored or finally deleted.';
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...rows.map((row) => {
    const item = document.createElement('div');
    item.className = 'deleted-item';
    item.dataset.pageId = row.id;
    const title = document.createElement('p');
    title.className = 'deleted-title';
    title.textContent = row.date ? `${row.title} · ${row.date}` : row.title;
    const actions = document.createElement('div');
    actions.className = 'actions deleted-actions';
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.textContent = 'Restore';
    restore.setAttribute('aria-label', `Restore ${row.title}`);
    restore.dataset.deletedAction = 'restore';
    restore.dataset.pageId = row.id;
    restore.disabled = busy;
    restore.addEventListener('click', () => onRestore?.(row.id));
    const finalDelete = document.createElement('button');
    finalDelete.type = 'button';
    finalDelete.textContent = 'Delete permanently';
    finalDelete.setAttribute('aria-label', `Delete ${row.title} permanently`);
    finalDelete.dataset.deletedAction = 'final-delete';
    finalDelete.dataset.pageId = row.id;
    finalDelete.disabled = busy || !signedIn;
    finalDelete.addEventListener('click', () => onFinalDelete?.(row.id));
    actions.append(restore, finalDelete);
    item.append(title, actions);
    return item;
  }));
}
