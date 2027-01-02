// PIXIE ui/app/sync/delete-line: the Home line delete action. It marks the page
// deleted through the session (the engine reparents any child and writes the
// numbered delete operation), persists, re-renders, and pushes the page when
// signed in. Deletion is immediate but never silent: an Undo bar offers the
// ordinary restore path for a few seconds, so a mistaken tap is one tap back
// while the protected delete/restore log still records both operations.
// ctx-contract: requires=el,isSignedIn,persist,pushSelected,render,restoreDeletedPage,session,state install-requires=el,isSignedIn,session,state provides=deletePage
import { pageTitle } from '../../../features/pages/page-library.mjs';

export function installDeleteLine(ctx) {
  const { el, session, isSignedIn } = ctx;
  const S = ctx.state;
  let undoTimer = null;

  function hideUndo() {
    if (undoTimer) { clearTimeout(undoTimer); undoTimer = null; }
    S.undoDeleteId = null;
    if (el['undo-bar']) el['undo-bar'].hidden = true;
    if (el['undo-delete']) el['undo-delete'].disabled = true;
  }

  function showUndo(page) {
    S.undoDeleteId = page.id;
    if (el['undo-text']) {
      el['undo-text'].textContent = `Deleted "${pageTitle(page)}"`;
    }
    if (el['undo-bar']) el['undo-bar'].hidden = false;
    if (el['undo-delete']) el['undo-delete'].disabled = false;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(hideUndo, 8000);
  }

  function deletePage(pageId) {
    const page = session.getLocal(pageId);
    if (!page || page.deleted) { ctx.render(); return; }
    session.deletePage(page);
    if (S.selectedId === pageId) S.selectedId = null;
    if (S.openPageId === pageId) S.openPageId = null;
    ctx.persist();
    ctx.render();
    showUndo(page);
    if (isSignedIn()) void ctx.pushSelected(session.getLocal(pageId));
  }

  el['undo-delete']?.addEventListener('click', async () => {
    const pageId = S.undoDeleteId;
    hideUndo();
    if (!pageId) return;
    // Serialize behind the delete's own push: restoring while that push
    // is still landing lets its deleted snapshot overwrite the restore.
    // The numbered delete operation still records first, then the
    // ordinary restore operation follows it.
    for (let i = 0; i < 400 && S.syncing; i += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    ctx.restoreDeletedPage(pageId);
  });

  Object.assign(ctx, { deletePage });
}
