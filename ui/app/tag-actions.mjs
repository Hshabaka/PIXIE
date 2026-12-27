// PIXIE ui/app/tag-actions: Tag definition operations and their event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { failureSummary, summarizeLedger } from '../../features/pages/sync-history.mjs';

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installTagActions(ctx) {
  const { el, session, isSignedIn, describe } = ctx;
  const S = ctx.state;
// Every tag definition operation reports its actual ledger in
// Diagnostics and Recent syncs (trigger 'tag'), with the budget
// it was held to. Blocked/conflict/partial outcomes record as
// 'held', never as a silent success.
async function tagAction(label, budget, action, describeResult, counts = () => ({ writes: 1, reads: 0 })) {
  if (S.syncing || S.quarantineResolving) {
    el['tags-status'].textContent = `Tag ${label} queued: it will run when the current sync finishes.`;
    S.queuedExplicitOperations.push(() => tagAction(label, budget, action, describeResult, counts));
    return null;
  }
  if (!isSignedIn()) {
    el['tags-status'].textContent = `Tag ${label} not started: sign in with Microsoft first.`;
    return null;
  }
  clearTimeout(S.syncTimer);
  const generation = ctx.beginSyncAttempt({ background: true });
  const started = performance.now();
  try {
    const result = (await ctx.guardedOperationRun(action)).value;
    const held = ['blocked', 'conflict', 'partial'].includes(result.status);
    ctx.setDiagnostics(
      `Tag ${label}: status ${result.status}; ${result.durationMs} ms; ` +
      `Graph requests ${result.requests?.graphRequests ?? 'n/a'}; ` +
      `Ledger: ${ctx.formatLedger(result.requests?.ledger ?? [])}. Budget: ${budget}.`,
    );
    const tagCounts = label === 'refresh'
      ? { writes: 0, reads: result.fetched ?? 0 }
      : held ? { writes: 0, reads: result.fetched ?? 0 } : counts(result);
    ctx.recordSyncHistory({
      operation: `tag-${label.replaceAll(' ', '-')}`,
      writes: tagCounts.writes, reads: tagCounts.reads,
      trigger: 'tag', outcome: held ? 'held' : 'synced',
      totalMs: result.durationMs,
      pushed: 0, fetched: 0,
      held: session.tagHeldIssues().length,
      conflicts: session.tags.conflicts().length,
      ledger: summarizeLedger(result.requests?.ledger ?? []),
    });
    el['tags-status'].textContent = describeResult(result);
    return result;
  } catch (error) {
    ctx.setDiagnostics(ctx.failureDiagnostics(`Tag ${label}`, error, started));
    ctx.recordSyncHistory({
      operation: `tag-${label.replaceAll(' ', '-')}`, writes: 0, reads: 0,
      trigger: 'tag', outcome: 'failed',
      totalMs: error?.syncDiagnostics?.durationMs ?? Math.round(performance.now() - started),
      pushed: 0, fetched: 0,
      held: session.tagHeldIssues().length,
      conflicts: session.tags.conflicts().length,
      ledger: summarizeLedger(error?.syncDiagnostics?.requests?.ledger ?? []),
      failure: failureSummary(error),
    });
    el['tags-status'].textContent =
      `Tag ${label} failed; nothing was silently changed.\n${describe(error)}`;
    ctx.scheduleRetry(error, null, { allowRetry: false });
    return null;
  } finally {
    const settled = ctx.finishSyncAttempt(generation);
    ctx.persist();
    ctx.render();
    if (settled) ctx.drainQueuedOperation();
  }
}
el['tag-select'].addEventListener('change', () => {
  S.selectedTagId = el['tag-select'].value || null;
  S.blockedTagId = null;
  ctx.render();
});
el['tag-refresh'].addEventListener('click', () => {
  void tagAction(
    'refresh',
    '1 tags-index + 1 content read per changed/new definition; warm no-change refresh is 1',
    () => session.tags.refresh(),
    (result) => `Tags refreshed: fetched ${result.fetched}, unchanged ${result.unchanged}, removed ${result.removed}. ` +
      (result.held.length ? `${result.held.length} held assignment(s) below. ` : '') +
      (result.unknownIds.length
        ? `Unknown tag id(s) preserved on pages: ${result.unknownIds.join(', ')}.`
        : 'No unknown tag ids.'),
  );
});
function duplicateTagName(name, exceptId = null) {
  return session.listTags().some((tag) => !tag.deleted && tag.id !== exceptId
    && tag.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}
el['tag-name'].addEventListener('input', () => el['tag-name'].removeAttribute('aria-invalid'));
el['tag-create'].addEventListener('click', () => {
  const name = el['tag-name'].value.trim();
  if (!name || duplicateTagName(name)) {
    el['tag-name'].setAttribute('aria-invalid', 'true');
    el['tags-status'].textContent = !name
      ? 'Type a tag name first. Nothing was created.'
      : `A tag named "${name}" already exists in the loaded list. Select it instead of creating a duplicate.`;
    el['tag-name'].focus();
    return;
  }
  el['tag-name'].removeAttribute('aria-invalid');
  void tagAction(
    'create',
    'device-active-stat + tag-write-put (small create-only PUT)',
    () => session.tags.createTag({
      id: `tag-${globalThis.crypto.randomUUID()}`,
      name,
      icon: el['tag-icon'].value.trim() || null,
      color: el['tag-color'].value.trim() || null,
    }),
    (result) => {
      if (result.status === 'created') {
        S.selectedTagId = result.tag.id;
        S.filledTagId = undefined;
        return `Tag "${result.tag.name}" created with stable id ${result.tag.id}. Assign it from Home checkboxes.`;
      }
      return 'That tag id already exists in the cloud; the cloud definition was loaded and nothing was overwritten.';
    },
  );
});
el['tag-save'].addEventListener('click', () => {
  if (!S.selectedTagId) return;
  const name = el['tag-name'].value.trim();
  if (!name || duplicateTagName(name, S.selectedTagId)) {
    el['tag-name'].setAttribute('aria-invalid', 'true');
    el['tags-status'].textContent = !name
      ? 'Tag name cannot be empty. Nothing was written.'
      : `Another loaded tag is already named "${name}". Nothing was written.`;
    el['tag-name'].focus();
    return;
  }
  el['tag-name'].removeAttribute('aria-invalid');
  void tagAction(
    'edit',
    'warm device-active-stat + tag-write-put (2); rename writes no page files',
    () => session.tags.updateTag(S.selectedTagId, {
      name,
      icon: el['tag-icon'].value.trim() || null,
      color: el['tag-color'].value.trim() || null,
      deleted: false,
    }),
    (result) => result.status === 'conflict'
      ? 'Tag edit conflict: the cloud definition changed too. Nothing was overwritten; choose below.'
      : `Tag "${result.tag.name}" saved (${result.status}). Pages keep the same tag id; no page was rewritten.`,
  );
});
el['tag-delete'].addEventListener('click', () => {
  if (!S.selectedTagId) return;
  void tagAction(
    'delete',
    'blocked while assigned: 0 requests; unassigned: device-active-stat + tag-write-put tombstone (2)',
    () => session.tags.deleteTag(S.selectedTagId),
    (result) => {
      if (result.status === 'blocked') {
        S.blockedTagId = S.selectedTagId;
        return `Delete blocked: this tag is still assigned to ${result.count} page(s). ` +
          'Assignments are preserved exactly as stored. Unassign it on Home, or use the explicit "Unassign all, then delete" choice.';
      }
      S.blockedTagId = null;
      return result.status === 'conflict'
        ? 'Delete held: the cloud definition was edited concurrently. Nothing was deleted; choose below.'
        : `Tag "${result.tag.name}" deleted (tombstone kept for concurrent assignments).`;
    },
  );
});
el['tag-unassign-delete'].addEventListener('click', () => {
  if (!S.selectedTagId) return;
  if (!globalThis.confirm('Unassign this tag from every page, then delete the definition? Each page is an ordinary conditional page write.')) return;
  void tagAction(
    'unassign-all delete',
    'Pull with active guard overlapped + bounded-parallel page PUTs + tombstone PUT (no resolve after reload)',
    () => session.tags.deleteTag(S.selectedTagId, { unassignAll: true }),
    (result) => {
      if (result.status === 'partial') {
        return `Unassign hit a page conflict; ${result.unassigned.length} page(s) unassigned. The tag definition was not deleted.`;
      }
      S.blockedTagId = null;
      return `Tag unassigned from ${result.unassigned?.length ?? 0} page(s), then deleted.`;
    },
    (result) => ({ writes: (result.unassigned?.length ?? 0) + 1, reads: 0 }),
  );
});
el['tag-held'].addEventListener('click', (event) => {
  const button = event.target.closest('[data-tag-held-action]');
  if (!button) return;
  const { tagHeldAction, tagId } = button.dataset;
  if (tagHeldAction === 'restore') {
    void tagAction(
      'restore',
      'device-active-stat + tag-write-put (2)',
      () => session.tags.restoreTag(tagId),
      (result) => `Tag "${result.tag.name}" restored; assignments are live again.`,
    );
  } else {
    void tagAction(
      'unassign held',
      'Pull + 1 conditional page PUT per assigned page; definition stays deleted',
      () => session.tags.unassignHeld(tagId),
      (result) => result.status === 'partial'
        ? `Unassign stopped at a page conflict after ${result.unassigned.length} page(s); the rest stay held and preserved.`
        : `Tag unassigned from ${result.unassigned.length} page(s); definition stays deleted.`,
      (result) => ({ writes: result.unassigned.length, reads: 0 }),
    );
  }
});
el['tag-conflict-mine'].addEventListener('click', () => {
  const conflict = session.tags.conflicts()[0];
  if (!conflict) return;
  void tagAction(
    'conflict resolution',
    'device-active-stat + conditional tag-write-put (2)',
    () => session.tags.resolveConflict(conflict.id, 'mine'),
    (result) => `Your tag definition "${result.tag.name}" is now final.`,
  );
});
el['tag-conflict-cloud'].addEventListener('click', () => {
  const conflict = session.tags.conflicts()[0];
  if (!conflict) return;
  void tagAction(
    'conflict resolution',
    'adopt reviewed cloud definition: 0 requests',
    () => session.tags.resolveConflict(conflict.id, 'cloud'),
    (result) => `Cloud tag definition "${result.tag.name}" adopted; your conflicting edit was discarded by your choice.`,
    () => ({ writes: 0, reads: 0 }),
  );
});
  Object.assign(ctx, { duplicateTagName, tagAction });
}
