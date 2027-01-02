// PIXIE ui/app/tag-actions: Tag definition operations and their event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { createTagAction } from './tags/tag-action.mjs';
import { cleanTagFieldDraft } from '../../features/tags/tag-flags.mjs';


// ctx-contract: requires=describe,el,isSignedIn,render,renderTagChip,session,state,tagPickers install-requires=describe,el,isSignedIn,session,state provides=refreshTags,tagAction
export function installTagActions(ctx) {
  const { el, session, isSignedIn, describe } = ctx;
  const S = ctx.state;
  const tagAction = createTagAction({
    ctx, el, S, session, isSignedIn, describe,
  });
// Every tag definition operation reports its actual ledger in
// Diagnostics and Recent syncs (trigger 'tag'), with the budget
// it was held to. Blocked/conflict/partial outcomes record as
// 'held', never as a silent success.
function duplicateTagName(name, exceptId = null) {
  return session.listTags().some((tag) => !tag.deleted && tag.id !== exceptId
    && tag.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}
el['tag-name'].addEventListener('input', () => {
  el['tag-name'].removeAttribute('aria-invalid');
  ctx.renderTagChip();
});
// Opening Tags asks for the definitions this device has not seen, so a
// tag created on another device shows up without a manual button.
function refreshTags() {
  return tagAction(
    'refresh',
    '1 tags-index + 1 content read per changed/new definition; warm no-change refresh is 1',
    () => session.tags.refresh(),
    (result) => `Tags refreshed: fetched ${result.fetched}, unchanged ${result.unchanged}, removed ${result.removed}. ` +
      (result.held.length ? `${result.held.length} held assignment(s) below. ` : '') +
      (result.unknownIds.length
        ? `Unknown tag id(s) preserved on pages: ${result.unknownIds.join(', ')}.`
        : 'No unknown tag ids.'),
    (result) => ({ writes: 0, reads: result.fetched ?? 0 }),
  );
}
function createTag() {
  const name = el['tag-name'].value.trim();
  if (!name || duplicateTagName(name)) {
    el['tag-name'].setAttribute('aria-invalid', 'true');
    el['tags-status'].textContent = !name
      ? 'Type a tag name first. Nothing was created.'
      : `A tag named "${name}" already exists in the loaded list. Select it instead of creating a duplicate.`;
    el['tag-name'].focus();
    return;
  }
  const fields = cleanedFields();
  if (!fields) return;
  el['tag-name'].removeAttribute('aria-invalid');
  void tagAction(
    'create',
    'device-active-stat + tag-write-put (small create-only PUT)',
    () => session.tags.createTag({
      id: `tag-${globalThis.crypto.randomUUID()}`,
      name,
      icon: ctx.tagPickers.icon.value || null,
      color: ctx.tagPickers.color.value || null,
      task: S.tagFlagsDraft?.task === true,
      personal: S.tagFlagsDraft?.personal === true,
      fields,
    }),
    (result) => {
      if (result.status === 'created') {
        S.selectedTagId = result.tag.id;
        S.filledTagId = undefined;
        return `Tag "${result.tag.name}" created with stable id ${result.tag.id}. Rename or delete it here.`;
      }
      return 'That tag id already exists in the cloud; the cloud definition was loaded and nothing was overwritten.';
    },
  );
}
function saveTag() {
  const name = el['tag-name'].value.trim();
  if (!name || duplicateTagName(name, S.selectedTagId)) {
    el['tag-name'].setAttribute('aria-invalid', 'true');
    el['tags-status'].textContent = !name
      ? 'Tag name cannot be empty. Nothing was written.'
      : `Another loaded tag is already named "${name}". Nothing was written.`;
    el['tag-name'].focus();
    return;
  }
  const fields = cleanedFields();
  if (!fields) return;
  el['tag-name'].removeAttribute('aria-invalid');
  void tagAction(
    'edit',
    'warm device-active-stat + tag-write-put (2); rename writes no page files',
    () => session.tags.updateTag(S.selectedTagId, {
      name,
      icon: ctx.tagPickers.icon.value || null,
      color: ctx.tagPickers.color.value || null,
      task: S.tagFlagsDraft?.task === true,
      personal: S.tagFlagsDraft?.personal === true,
      fields,
      deleted: false,
    }),
    (result) => result.status === 'conflict'
      ? 'Tag edit conflict: the cloud definition changed too. Nothing was overwritten; choose below.'
      : `Tag "${result.tag.name}" saved (${result.status}). Pages keep the same tag id; no page was rewritten.`,
  );
}
// A switch writes the draft only. Nothing is stored until Save, which is the
// same rule the name, the icon and the colour already follow.
for (const [id, flag] of [['tag-task', 'task'], ['tag-personal', 'personal']]) {
  el[id].addEventListener('change', () => {
    S.tagFlagsDraft = { ...(S.tagFlagsDraft ?? { task: false, personal: false }), [flag]: el[id].checked };
  });
}
// Field definitions are draft-only until Save, like the name and
// flags. Add/remove redraw the rows; name/type edits only touch the
// draft, so a render never rebuilds the row being edited.
function fieldDraft() {
  if (!Array.isArray(S.tagFieldsDraft)) S.tagFieldsDraft = [];
  return S.tagFieldsDraft;
}
el['tag-field-add']?.addEventListener('click', () => {
  fieldDraft().push({
    id: `field-${globalThis.crypto.randomUUID()}`, name: '', type: 'text',
  });
  ctx.render();
  const inputs = el['tag-fields']?.querySelectorAll('[data-tag-field-name]');
  inputs?.[inputs.length - 1]?.focus();
});
el['tag-fields']?.addEventListener('input', (event) => {
  const id = event.target.dataset?.tagFieldName;
  const field = id && fieldDraft().find((entry) => entry.id === id);
  if (field) field.name = event.target.value;
});
el['tag-fields']?.addEventListener('change', (event) => {
  const id = event.target.dataset?.tagFieldType;
  const field = id && fieldDraft().find((entry) => entry.id === id);
  if (field) field.type = event.target.value;
});
el['tag-fields']?.addEventListener('click', (event) => {
  const id = event.target.closest?.('[data-tag-field-remove]')
    ?.dataset.tagFieldRemove;
  if (!id) return;
  S.tagFieldsDraft = fieldDraft().filter((entry) => entry.id !== id);
  el['tags-status'].textContent =
    'Field removed from the draft. Saving removes the definition; values already saved on pages are kept.';
  ctx.render();
});
// The cleaned draft, or null with the reason shown and nothing written.
function cleanedFields() {
  const result = cleanTagFieldDraft(fieldDraft());
  if (result.error) {
    el['tags-status'].textContent = result.error;
    el['tag-fields']?.querySelector('input')?.focus();
    return null;
  }
  return result.fields;
}
el['tag-save'].addEventListener('click', () => {
  if (S.selectedTagId) saveTag(); else createTag();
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
  Object.assign(ctx, { refreshTags, tagAction });
}
