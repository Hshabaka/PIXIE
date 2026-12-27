// PIXIE ui/app/sync/outline: selected-row edit-bar action wiring.
// Flushes pending editor text, applies the pure outline plan, and
// pushes a delete immediately. Installed on shared ctx/S.
import { planOutlineAction } from '../../../features/pages/outline-actions.mjs';

export function installSyncOutline(ctx) {
  const { session, isSignedIn } = ctx;
  const S = ctx.state;
function applyOutlineAction(pageId, action, argument) {
  if (action === 'move' && argument === undefined) {
    S.outlinePanel = S.outlinePanel === 'move' ? null : 'move';
    ctx.render();
    return;
  }
  if (action === 'tag' && argument === undefined) {
    S.outlinePanel = S.outlinePanel === 'tag' ? null : 'tag';
    ctx.render();
    return;
  }
  // Flush a pending editor save first so structural planning
  // and tag toggles never overwrite typed-but-unsaved fields.
  clearTimeout(S.saveTimer);
  const edited = ctx.currentEditedPage();
  if (edited) session.setLocal(edited);
  const plan = planOutlineAction(
    session.listLocal(), pageId, action, argument, session.listTags());
  if (!plan) { ctx.render(); return; }
  S.selectedId = pageId;
  if (plan.delete) {
    const page = session.getLocal(pageId);
    S.outlineSelectedId = null;
    S.outlinePanel = null;
    if (S.focusedPageId === pageId) S.focusedPageId = null;
    if (page) session.deletePage(page);
    ctx.persist();
    ctx.render();
    if (isSignedIn()) void ctx.pushSelected(session.getLocal(pageId));
    return;
  }
  for (const update of plan.updates) session.setLocal(update);
  if (action === 'move') S.outlinePanel = null;
  ctx.persist();
  ctx.scheduleAutoSync();
  ctx.render();
}

  Object.assign(ctx, { applyOutlineAction });
}
