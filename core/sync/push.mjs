// PIXIE core/sync/push: conditional page Push and explicit resolve.
// Review first, If-Match write, three-way merge or visible conflict;
// edit during write stays dirty. Installed on shared ctx/S.
import { normalizePage, pagePath, parsePage, serializePage } from '../page.mjs';
import { mergePages } from '../merge.mjs';
import { assertRecordFilename } from '../schema-registry.mjs';

// ctx-contract: requires=conflict,isDirty,serializedPage,state,store install-requires=state provides=push,resolveWith
export function installSyncPush(ctx) {
  const S = ctx.state;
async function push(pageInput, { reviewedEntry = undefined } = {}) {
    const page = normalizePage(pageInput);
    S.local.set(page.id, page);
    const startVersion = S.localVersions.get(page.id) ?? 0;
    const originalBase = S.base.get(page.id) ?? null;
    const originalAbsent = S.absent.has(page.id);
    const finish = (result) => {
      if ((S.localVersions.get(page.id) ?? 0) === startVersion) return result;
      // Edit landed during the write: keep it dirty against the
      // pre-push base so the next sync three-way merges it with
      // the cloud state this push just proved. Never overwrite it.
      if (originalBase) S.base.set(page.id, originalBase); else S.base.delete(page.id);
      if (originalAbsent) S.absent.add(page.id); else S.absent.delete(page.id);
      return { ...result, localChangedDuringPush: true };
    };
    const path = pagePath(page.id);

    // Review first, upload second. If another writer lands between
    // review and conditional write, review again; stale bytes are
    // never sent as an unconditional overwrite.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const known = S.base.get(page.id);
      // The session may pass the entry it just reviewed for the
      // delete/restore transition check; reuse it once instead of
      // reading the same page twice. Retries always read fresh.
      const entry = attempt === 0 && reviewedEntry !== undefined
        ? reviewedEntry
        : ctx.store.readContent
          ? await ctx.store.readContent(path, {
            reason: 'page-review',
            knownItemId: known?.id ?? reviewedEntry?.id ?? null,
          })
          : await ctx.store.read(path);

      if (!entry) {
        if (known || S.absent.has(page.id)) {
          if (page.deleted && !ctx.isDirty(page.id, page)) {
            S.base.delete(page.id);
            S.absent.add(page.id);
            return finish({ status: 'already-deleted', reviewed: true, rev: null, remoteBefore: null });
          }
          return finish(ctx.conflict(page, null, null, 'remote-deleted', null));
        }
        try {
          const { rev, id } = await ctx.store.write(path, ctx.serializedPage(page), null);
          S.base.set(page.id, { page, rev, id: id ?? null });
          S.absent.delete(page.id);
          return finish({ status: 'synced', reviewed: true, rev, id: id ?? null, remoteBefore: null });
        } catch (error) {
          if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
          continue;
        }
      }

      const remote = assertRecordFilename('page', path, parsePage(entry.text));
      S.absent.delete(page.id);
      // A conditional PUT may have landed while its response was
      // lost to a network failure; the safe replay then gets 412
      // and re-review finds identical bytes already in the cloud.
      // Adopt that revision instead of manufacturing a conflict
      // or writing the same page again.
      if (ctx.serializedPage(remote) === ctx.serializedPage(page)) {
        if ((S.localVersions.get(page.id) ?? 0) === startVersion) S.local.set(page.id, remote);
        S.base.set(page.id, { page: remote, rev: entry.rev, id: entry.id ?? known?.id ?? null });
        return finish({
          status: 'synced', reviewed: true, rev: entry.rev, id: entry.id ?? known?.id ?? null,
          page: remote, remoteBefore: { page: remote, rev: entry.rev },
        });
      }
      if (known?.rev === entry.rev) {
        try {
          const { rev, id } = await ctx.store.write(path, ctx.serializedPage(page), entry.rev, {
            knownItemId: entry.id ?? known?.id ?? null,
          });
          S.base.set(page.id, { page, rev, id: id ?? entry.id ?? known?.id ?? null });
          return finish({ status: 'synced', reviewed: true, rev, id: id ?? entry.id ?? known?.id ?? null, remoteBefore: { page: remote, rev: entry.rev } });
        } catch (error) {
          if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
          continue;
        }
      }

      // Returning/stale device: cloud moved since the exact base.
      // Merge against that base or stop with both versions kept.
      const ancestor = known?.page ?? { ...page, title: '', lines: [], tags: [], date: null, icon: null, color: null, parentId: null, order: 0, tabId: null, links: [], taskDone: false, reminderAt: null, repeat: null, deleted: false, isFolder: false };
      const merged = mergePages(ancestor, page, remote);
      if (!merged.ok) {
        return finish({
          status: 'conflict', reviewed: true, conflicts: merged.conflicts,
          local: page, remote, remoteRev: entry.rev, remoteId: entry.id ?? null,
        });
      }
      try {
        const { rev, id } = await ctx.store.write(path, serializePage(merged.page), entry.rev, {
          knownItemId: entry.id ?? known?.id ?? null,
        });
        if ((S.localVersions.get(page.id) ?? 0) === startVersion) S.local.set(page.id, merged.page);
        S.base.set(page.id, { page: merged.page, rev, id: id ?? entry.id ?? known?.id ?? null });
        return finish({ status: 'merged', reviewed: true, rev, id: id ?? entry.id ?? known?.id ?? null, page: merged.page, remoteBefore: { page: remote, rev: entry.rev } });
      } catch (error) {
        if (error.code !== 'rev-mismatch' || attempt === 3) throw error;
      }
    }
    throw new Error('push kept conflicting with newer cloud revisions');
  }

async function resolveWith(pageInput, remoteRev, { knownItemId = null } = {}) {
    const page = normalizePage(pageInput);
    S.local.set(page.id, page);
    const startVersion = S.localVersions.get(page.id) ?? 0;
    const originalBase = S.base.get(page.id) ?? null;
    const originalAbsent = S.absent.has(page.id);
    const finish = (result) => {
      if ((S.localVersions.get(page.id) ?? 0) === startVersion) return result;
      if (originalBase) S.base.set(page.id, originalBase); else S.base.delete(page.id);
      if (originalAbsent) S.absent.add(page.id); else S.absent.delete(page.id);
      return { ...result, localChangedDuringPush: true };
    };
    if (remoteRev === null && page.deleted) {
      S.base.delete(page.id);
      S.absent.add(page.id);
      return finish({ status: 'already-deleted', reviewed: true, rev: null, remoteBefore: null });
    }
    try {
      const { rev, id } = await ctx.store.write(pagePath(page.id), ctx.serializedPage(page), remoteRev, { knownItemId });
      S.base.set(page.id, { page, rev, id: id ?? knownItemId ?? null });
      S.absent.delete(page.id);
      return finish({ status: 'synced', reviewed: true, rev, id: id ?? knownItemId ?? null });
    } catch (error) {
      if (error.code !== 'rev-mismatch') throw error;
      const entry = ctx.store.readContent
        ? await ctx.store.readContent(pagePath(page.id), { reason: 'page-review', knownItemId })
        : await ctx.store.read(pagePath(page.id));
      if (!entry) return finish(ctx.conflict(page, null, null, 'remote-deleted', null));
      const remote = assertRecordFilename('page', pagePath(page.id), parsePage(entry.text));
      // The explicit final choice may have landed while its
      // response was lost. Identical bytes are success, not a
      // manufactured second conflict.
      if (ctx.serializedPage(remote) === ctx.serializedPage(page)) {
        if ((S.localVersions.get(page.id) ?? 0) === startVersion) S.local.set(page.id, remote);
        S.base.set(page.id, { page: remote, rev: entry.rev, id: entry.id ?? knownItemId ?? null });
        S.absent.delete(page.id);
        return finish({
          status: 'synced', reviewed: true, rev: entry.rev, id: entry.id ?? knownItemId ?? null,
          page: remote, remoteBefore: { page: remote, rev: entry.rev },
        });
      }
      return finish(ctx.conflict(page, remote, entry.rev, 'changed-during-resolution', entry.id ?? null));
    }
  }

  Object.assign(ctx, { push, resolveWith });
}
