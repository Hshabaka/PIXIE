// PIXIE ui/app/page-view-actions: edit mode for the clean page.
// Installed by ui/app.mjs with ctx and S. The page shows its title,
// text and lines; the pencil swaps title and text for their inputs
// in place. Nothing here writes: the save path still reads the same
// inputs, so a page edit is the one edit it always was.
export function installPageViewActions(ctx) {
  const { el } = ctx;
  const S = ctx.state;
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
  el['page-edit'].addEventListener('click', toggleEdit);
  Object.assign(ctx, { startPageEdit: startEdit, stopPageEdit: stopEdit });
}
