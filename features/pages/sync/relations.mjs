// PIXIE features/pages/sync/relations: Candidate tree/relation judgement and exact cloud-page review reads.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { normalizePage, pagePath, parsePage } from '../../../core/page.mjs';
import { analyzePageTree } from '../../../core/page-tree.mjs';

// ctx-contract: requires=engine,state,store install-requires=state provides=blockingRelationIssues,candidatePages,cloudPage,relationConflict,relationIssues
export function installRelations(ctx) {
  const S = ctx.state;
function candidatePages(proposed = null) {
  const pages = new Map(ctx.engine.listLocal().map((page) => [page.id, page]));
  // Pull already fetched exact held remote revisions. Overlay
  // them so a concurrent parent move is judged against cloud
  // state, not this device's stale copy, with no extra request.
  for (const [id, entry] of S.pullHeldEntries) pages.set(id, entry.page);
  if (proposed) pages.set(proposed.id, normalizePage(proposed));
  return [...pages.values()];
}
function relationIssues(proposed = null) {
  return analyzePageTree(ctx.candidatePages(proposed)).issues;
}
function blockingRelationIssues(page) {
  const proposed = normalizePage(page);
  if (proposed.deleted) return [];
  const base = ctx.engine.basePage(proposed.id);
  // Editing content on an already-orphaned/cyclic page does not
  // worsen the relation and must not be trapped. A new/changed
  // parent link is judged before upload.
  if (base && base.parentId === proposed.parentId) return [];
  return ctx.relationIssues(proposed).filter((issue) =>
    issue.pageId === proposed.id || issue.pageIds?.includes(proposed.id));
}
function relationConflict(page, issues) {
  const base = ctx.engine.basePage(page.id);
  return {
    status: 'conflict',
    reviewed: true,
    reason: issues[0].type,
    relationIssues: issues,
    conflicts: issues.map((issue) => ({ line: -1, reason: issue.type, ...issue })),
    local: normalizePage(page),
    remote: base,
    remoteRev: ctx.engine.baseRev(page.id),
  };
}

async function cloudPage(id) {
  const entry = ctx.store.readContent
    ? await ctx.store.readContent(pagePath(id), { reason: 'page-review' })
    : await ctx.store.read(pagePath(id), { reason: 'page-review' });
  return entry ? { page: parsePage(entry.text), rev: entry.rev } : null;
}

  Object.assign(ctx, { candidatePages, relationIssues, blockingRelationIssues, relationConflict, cloudPage });
}
