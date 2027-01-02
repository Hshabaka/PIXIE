// PIXIE features/tags/session/delete: assigned-tag delete guard.
// Blocked by default with count; explicit unassign-all overlaps the
// active guard with Pull and unassigns pages bounded-parallel before
// the tombstone write. Installed on shared ctx/S.
import { planTagDelete } from '../../../core/tag.mjs';

// ctx-contract: requires=analysis,listPages,prepareDefinition,pullPages,pushPage,requireActive,requireEntry,state,writeDefinition install-requires=state provides=deleteInner,unassignFromPages
export function installTagDelete(ctx) {
  const S = ctx.state;
async function unassignFromPages(tagId, pageIds, { prepare = null } = {}) {
    if (!ctx.pushPage || !ctx.pullPages) {
      throw new Error('Page sync is unavailable, so assignments cannot be changed safely. Nothing was written.');
    }
    // Fresh Pull first: assignments are judged on cloud state.
    // The deactivation guard (and legacy tag-id resolve) are
    // independent reads, so they overlap Pull instead of adding
    // serial round trips after it; no page write starts until
    // the guard has passed, and each unassign remains an
    // ordinary conditional page PUT reusing the Pull index.
    const activeOutcome = ctx.requireActive('Tag unassign upload')
      .then(() => null, (error) => error);
    const prepareOutcome = prepare
      ? Promise.resolve().then(prepare).then(
        (value) => value, () => null, // write path resolves normally
      )
      : Promise.resolve(null);
    let pullError = null;
    try { await ctx.pullPages(); } catch (error) { pullError = error; }
    const [activeError, prepared] = await Promise.all([
      activeOutcome, prepareOutcome,
    ]);
    if (pullError) throw pullError;
    if (activeError) throw activeError;
    const current = ctx.listPages()
      .filter((page) => !page.deleted && page.tags.includes(tagId));
    // Independent pages unassign with bounded parallelism, like
    // dirty-page Push. A conflict on one page never deletes the
    // tag and never hides the pages that did unassign.
    const results = new Array(current.length);
    let cursor = 0;
    await Promise.all(Array.from(
      { length: Math.min(4, current.length) },
      async () => {
        while (cursor < current.length) {
          const at = cursor++;
          const page = current[at];
          try {
            results[at] = await ctx.pushPage({
              ...page, tags: page.tags.filter((id) => id !== tagId),
            });
          } catch (error) {
            results[at] = { status: 'failed', error };
          }
        }
      },
    ));
    const unassigned = current
      .filter((page, at) => ['synced', 'merged', 'already-deleted']
        .includes(results[at]?.status))
      .map((page) => page.id);
    const conflictAt = results.findIndex((result) =>
      !['synced', 'merged', 'already-deleted', 'failed']
        .includes(result?.status));
    if (conflictAt >= 0) {
      return {
        unassigned, conflictPageId: current[conflictAt].id, pageIds, prepared,
      };
    }
    const failed = results.find((result) => result?.status === 'failed');
    if (failed) throw failed.error;
    return { unassigned, conflictPageId: null, pageIds, prepared };
  }

  async function deleteInner(id, { unassignAll = false } = {}) {
    const entry = ctx.requireEntry(id);
    const plan = planTagDelete(entry.tag, ctx.listPages(), { unassignAll });
    if (plan.action === 'already-deleted') {
      return { status: 'already-deleted', tag: entry.tag, held: ctx.analysis().held };
    }
    if (plan.action === 'blocked') {
      // Guarded by default: no write, no cascade, no orphan.
      // Assignments stay exactly as stored until the user makes
      // the explicit unassign-all choice.
      return {
        status: 'blocked', reason: 'tag-assigned',
        count: plan.count, pageIds: plan.pageIds, tag: entry.tag,
      };
    }
    let unassigned = [];
    let prepared = null;
    if (plan.action === 'unassign-all-then-delete') {
      const result = await ctx.unassignFromPages(id, plan.pageIds, {
        prepare: () => ctx.prepareDefinition(entry),
      });
      unassigned = result.unassigned;
      prepared = result.prepared;
      if (result.conflictPageId) {
        return {
          status: 'partial', reason: 'unassign-conflict',
          unassigned, conflictPageId: result.conflictPageId, tag: entry.tag,
        };
      }
    }
    const latest = S.entries.get(id) ?? entry;
    const written = await ctx.writeDefinition(
      latest, { ...latest.tag, deleted: true }, prepared,
    );
    return { ...written, unassigned, held: ctx.analysis().held };
  }

  Object.assign(ctx, { unassignFromPages, deleteInner });
}
