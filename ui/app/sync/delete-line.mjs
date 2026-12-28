// PIXIE ui/app/sync/delete-line: the Home line delete action. It marks the page
// deleted through the session (the engine reparents any child and writes the
// delete), persists, re-renders, and pushes the page when signed in.
export function installSyncOutline(ctx) {
  const { session, isSignedIn } = ctx;
  const S = ctx.state;
function deletePage(pageId) {
  const page = session.getLocal(pageId);
  if (!page || page.deleted) { ctx.render(); return; }
  session.deletePage(page);
  if (S.selectedId === pageId) S.selectedId = null;
  ctx.persist();
  ctx.render();
  if (isSignedIn()) void ctx.pushSelected(session.getLocal(pageId));
}
  Object.assign(ctx, { deletePage });
}
