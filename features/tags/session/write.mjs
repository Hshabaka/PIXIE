// PIXIE features/tags/session/write: conditional tag-definition writes.
// Create-only create, If-Match edit/rename/delete/restore writes,
// merge-on-mismatch or visible conflict, explicit conflict choice.
// Installed on shared ctx/S; budgets unchanged.
import { createTag, mergeTagDefinitions, serializeTag, tagPath } from '../../../core/tag.mjs';

// ctx-contract: requires=adopt,readRemote,requireActive,state,store install-requires=state provides=createInner,prepareDefinition,resolveConflictInner,writeDefinition
export function installTagWrite(ctx) {
  const S = ctx.state;
async function prepareDefinition(entry) {
    if (entry.id) return { id: entry.id, rev: entry.rev };
    const cached = ctx.store.knownItem?.(tagPath(entry.tag.id), entry.rev);
    if (cached?.id) return { id: cached.id, rev: entry.rev };
    if (!ctx.store.stat) return null;
    const stat = await ctx.store.stat(tagPath(entry.tag.id));
    return stat ? { id: stat.id ?? null, rev: stat.rev } : { absent: true };
  }

  async function writeDefinition(base, proposed, prepared = null) {
    await Promise.all([
      ctx.store.ensureLayout(),
      ctx.requireActive('Tag definition upload'),
    ]);
    if (prepared?.absent) {
      S.entries.delete(proposed.id);
      return { status: 'conflict', reason: 'tag-definition-removed', tag: proposed };
    }
    const knownItemId = base.id ?? prepared?.id ?? null;
    try {
      const { rev, id } = await ctx.store.write(
        tagPath(proposed.id), serializeTag(proposed), base.rev,
        { knownItemId },
      );
      ctx.adopt(proposed, rev, id ?? knownItemId);
      return { status: 'synced', tag: proposed };
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
    }
    const remote = await ctx.readRemote(proposed.id);
    if (!remote) {
      // The definition file was removed outside PIXIE. Nothing
      // is resurrected silently; the assignment, if any, becomes
      // a visible unknown-id issue after refresh.
      S.entries.delete(proposed.id);
      return { status: 'conflict', reason: 'tag-definition-removed', tag: proposed };
    }
    const merged = mergeTagDefinitions(base.tag, proposed, remote.tag);
    if (!merged.ok) {
      S.conflicts.set(proposed.id, {
        local: proposed, remote: remote.tag, remoteRev: remote.rev,
        remoteId: remote.id ?? null, conflicts: merged.conflicts,
      });
      S.entries.set(proposed.id, remote);
      return {
        status: 'conflict', reason: merged.conflicts[0]?.reason,
        conflicts: merged.conflicts, local: proposed, remote: remote.tag,
      };
    }
    if (serializeTag(merged.tag) === serializeTag(remote.tag)) {
      ctx.adopt(remote.tag, remote.rev, remote.id);
      return { status: 'merged', tag: remote.tag };
    }
    const { rev, id } = await ctx.store.write(
      tagPath(proposed.id), serializeTag(merged.tag), remote.rev,
      { knownItemId: remote.id ?? null },
    );
    ctx.adopt(merged.tag, rev, id ?? remote.id);
    return { status: 'merged', tag: merged.tag };
  }

async function createInner({
    id, name, icon = null, color = null, task = false, personal = false,
    fields = [],
  }) {
    const tag = createTag({
      id, name, icon, color, task, personal, fields,
    });
    await ctx.store.ensureLayout();
    await ctx.requireActive('Tag definition upload');
    try {
      const { rev, id } = await ctx.store.write(tagPath(tag.id), serializeTag(tag), null);
      ctx.adopt(tag, rev, id);
      return { status: 'created', tag };
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
      const remote = await ctx.readRemote(tag.id);
      if (remote) ctx.adopt(remote.tag, remote.rev, remote.id);
      return {
        status: 'conflict', reason: 'tag-id-exists',
        local: tag, remote: remote?.tag ?? null,
      };
    }
  }

async function resolveConflictInner(id, choice) {
      const conflict = S.conflicts.get(id);
      if (!conflict) throw new Error('No tag conflict is waiting for this definition.');
      if (choice === 'cloud') {
        ctx.adopt(conflict.remote, conflict.remoteRev, conflict.remoteId);
        return { status: 'synced', tag: conflict.remote };
      }
      await ctx.store.ensureLayout();
      await ctx.requireActive('Tag definition upload');
      const { rev, id: itemId } = await ctx.store.write(
        tagPath(id), serializeTag(conflict.local), conflict.remoteRev,
        { knownItemId: conflict.remoteId ?? null },
      );
      ctx.adopt(conflict.local, rev, itemId ?? conflict.remoteId);
      return { status: 'synced', tag: conflict.local };
    }


  Object.assign(ctx, { prepareDefinition, writeDefinition, createInner, resolveConflictInner });
}
