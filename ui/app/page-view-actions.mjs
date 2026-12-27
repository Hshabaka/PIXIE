// PIXIE ui/app/page-view-actions: edit mode for the clean page.
// Installed by ui/app.mjs with ctx and S. The page shows its title,
// text and lines; the pencil swaps title and text for their inputs
// in place. Nothing here writes: the save path still reads the same
// inputs, so a page edit is the one edit it always was.
import { createIcon } from '../icons.mjs';

export function installPageViewActions(ctx) {
  const { el } = ctx;
  const S = ctx.state;
  el['focused-back'].replaceChildren(createIcon('back', { label: 'All pages' }));
  el['page-edit'].replaceChildren(createIcon('edit', { label: 'Edit page' }));
  el['page-collapse'].replaceChildren(createIcon('down', { label: 'Collapse lines' }));
  el['open-fields'].prepend(createIcon('tag', { className: 'page-head-fields-icon' }));
function startEdit() {
    S.pageEditing = true;
    ctx.render();
    el['page-title'].focus();
  }
function stopEdit() {
    S.pageEditing = false;
    ctx.render();
    el['page-edit'].focus();
  }
function toggleEdit() {
    if (!S.focusedPageId) return;
    if (S.pageEditing) stopEdit(); else startEdit();
  }
function toggleCollapse() {
    S.pageCollapsed = !S.pageCollapsed;
    el['page-collapse'].setAttribute('aria-expanded', String(!S.pageCollapsed));
    ctx.render();
  }
  el['page-collapse'].addEventListener('click', toggleCollapse);
  el['page-edit'].addEventListener('click', toggleEdit);
  Object.assign(ctx, { startPageEdit: startEdit, stopPageEdit: stopEdit });
}
