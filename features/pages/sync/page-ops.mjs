// PIXIE features/pages/sync/page-ops: the page operations a sync session exposes - create, set local, delete with its plan, and the per-page questions the UI asks.
// Extracted from sync-session.mjs. ctx and S are passed in.
import { createPage, normalizePage } from '../../../core/page.mjs';
import { deleteParentPlan } from '../../../core/page-tree.mjs';

export function createPageOps(ctx, S) {
  return {
    createLocalPage: ({ id, title = '', lines = [], tags = [], date = null, icon = null, color = null, parentId = null, order = 0, tabId = null, links = [], taskDone = false, reminderAt = null, repeat = null }) => {
      const page = createPage({ id, title, lines, tags, date, icon, color, parentId, order, tabId, links, taskDone, reminderAt, repeat });
      ctx.engine.setLocal(page);
      return page;
    },
    setLocal: (page) => ctx.engine.setLocal(normalizePage(page)),
    // Explicit delete intent. Default: children move to the nearest live
    // ancestor/root after the delete syncs. Cascade deletes live descendants
    // locally only when explicitly chosen; each still syncs as its own
    // numbered delete transition.
    deletePage: (page, { cascade = false } = {}) => {
      const plan = deleteParentPlan(ctx.candidatePages(page), page.id, { cascade });
      ctx.engine.setLocal({ ...normalizePage(page), deleted: true });
      for (const id of plan.cascadeIds) {
        const descendant = ctx.engine.getLocal(id);
        if (descendant && !descendant.deleted) {
          ctx.engine.setLocal({ ...descendant, deleted: true });
        }
      }
      return plan;
    },
    markAbsent: (page) => ctx.engine.markAbsent(page),
    absentIds: () => ctx.engine.exportState().absent ?? [],
    setDeviceActive: (targetDeviceId, active) => ctx.lifecycle.setDeviceActive(targetDeviceId, active),
    deleteDevice: (targetDeviceId) => ctx.lifecycle.deleteDevice(targetDeviceId),
    readOperations: () => ctx.lifecycle.readOperations(),
    getLocal: (id) => ctx.engine.getLocal(id),
    listLocal: () => ctx.engine.listLocal(),
    isDirty: (page) => ctx.engine.isDirty(page.id, page),
    conflictFor: (id) => S.conflicts.get(id) ?? null,
    heldFor: (id) => S.heldIds.has(id),
    conflicts: () => [...S.conflicts.values()],
    relationIssues: () => ctx.relationIssues(),
  };
}
