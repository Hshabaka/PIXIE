// PIXIE ui/app/settings-deleted-actions: Deleted pages restore and guarded final-delete actions.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.
import { pageTitle } from '../../features/pages/page-library.mjs';
import { describeFinalDelete } from '../../features/pages/deleted-pages-model.mjs';

// ctx-contract: requires=describe,deviceId,el,isSignedIn,lifecycleAction,persist,pushSelected,render,scheduleAutoSync,session,state install-requires=describe,deviceId,el,isSignedIn,session,state provides=finalDeletePage,restoreDeletedPage
export function installSettingsDeletedActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
function restoreDeletedPage(pageId) {
  const page = session.getLocal(pageId);
  if (!page || !page.deleted) return;
  const restored = { ...page, deleted: false };
  session.setLocal(restored);
  S.selectedId = pageId;
  ctx.persist();
  el['deleted-status'].textContent = isSignedIn()
    ? `Restoring "${pageTitle(page)}" and syncing the restore operation...`
    : `"${pageTitle(page)}" restored on this device. Sign in and sync to record the restore operation.`;
  ctx.render();
  if (isSignedIn()) void ctx.pushSelected(session.getLocal(pageId));
  else ctx.scheduleAutoSync();
}
function finalDeletePage(pageId) {
  const page = session.getLocal(pageId);
  if (!page || !page.deleted) return;
  void ctx.lifecycleAction('Final delete', 'cleanup',
    async () => {
      if (!globalThis.confirm(
        `Delete "${pageTitle(page)}" permanently? This runs the guarded cleanup: it removes only deletions every active device applied, with a snapshot covering them. Other eligible deleted pages may be finalized too.`)) {
        return { status: 'cancelled', cleanedSeqs: [], remainingSeqs: [], removedPageIds: [], durationMs: 0, requests: { graphRequests: 0, ledger: [] } };
      }
      const result = await session.cleanup();
      for (const id of result.removedPageIds) {
        const removed = session.getLocal(id);
        if (removed && !session.isDirty(removed)) session.markAbsent(removed);
      }
      return result;
    },
    (result) => describeFinalDelete(result, { id: pageId, title: pageTitle(page) }),
    (result) => ({
      writes: (result.cleanedSeqs?.length ?? 0) + (result.removedPageIds?.length ?? 0),
      reads: result.remainingSeqs?.length ?? 0,
    }),
    { statusId: 'deleted-status' });
}
  Object.assign(ctx, { finalDeletePage, restoreDeletedPage });
}
