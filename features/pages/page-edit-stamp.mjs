// PIXIE features/pages/page-edit-stamp: when a page counts as edited. The
// timestamp rides on the page record itself, so it syncs and backs up with
// the page instead of living in a side file. A write that changes nothing a
// person can see keeps the stamp it already had, so a background save cannot
// make every page look freshly edited.
const EDITABLE = ['title', 'lines', 'tags', 'date', 'icon', 'color', 'parentId',
  'order', 'tabId', 'links', 'taskDone', 'reminderAt', 'repeat'];

function same(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

export function stampEdit(before, after, now = new Date().toISOString()) {
  if (!before) return after?.editedAt ?? now;
  const changed = EDITABLE.some((field) => !same(before[field], after[field]));
  return changed ? now : (before.editedAt ?? after.editedAt ?? null);
}
