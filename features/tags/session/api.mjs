// PIXIE features/tags/session/api: public tag-session API surface.
// Thin measured wrappers plus list/get/held/conflict/state accessors;
// all rules live in state/refresh/write/delete modules.
import { normalizeTag } from '../../../core/tag.mjs';
import { assertRegisteredVisualTokens } from '../../../core/visual-tokens.mjs';

export function createTagApi(ctx) {
  const S = ctx.state;
return {
    refresh: ctx.refresh,
    refreshForUnknown: ctx.refreshForUnknown,
    noteUnknown: ctx.noteUnknown,
    pendingUnknownIds: () => [...S.pendingUnknown],
    createTag: (input) => ctx.run('tag-create', () => ctx.createInner(input)),
    updateTag: (id, fields) => ctx.run('tag-update', async () => {
      const entry = ctx.requireEntry(id);
      assertRegisteredVisualTokens({
        icon: 'icon' in fields ? fields.icon : null,
        color: 'color' in fields ? fields.color : null,
      }, (message) => new Error(message));
      const proposed = normalizeTag({ ...entry.tag, ...fields, id });
      return ctx.writeDefinition(entry, proposed);
    }),
    deleteTag: (id, options) => ctx.run('tag-delete', () => ctx.deleteInner(id, options)),
    // Definition fields: one conditional definition write each,
    // reported through the same measured tag operation.
    addField: (id, field) => ctx.run('tag-field-add', () => ctx.addFieldInner(id, field)),
    updateField: (id, fieldId, changes) =>
      ctx.run('tag-field-update', () => ctx.updateFieldInner(id, fieldId, changes)),
    removeField: (id, fieldId) =>
      ctx.run('tag-field-remove', () => ctx.removeFieldInner(id, fieldId)),
    moveField: (id, fieldId, offset) =>
      ctx.run('tag-field-move', () => ctx.moveFieldInner(id, fieldId, offset)),
    setTask: (id, task) => ctx.run('tag-task', () => ctx.setTaskInner(id, task)),
    restoreTag: (id) => ctx.run('tag-restore', async () => {
      const entry = ctx.requireEntry(id);
      return ctx.writeDefinition(entry, { ...entry.tag, deleted: false });
    }),
    // Explicit held resolution: remove the assignment from every
    // page that still references the tombstone. The definition
    // itself stays deleted; nothing is cascade-removed.
    unassignHeld: (id) => ctx.run('tag-unassign-held', async () => {
      const entry = ctx.requireEntry(id);
      const result = await ctx.unassignFromPages(id, ctx.analysis().assigned.get(id) ?? []);
      return {
        status: result.conflictPageId ? 'partial' : 'unassigned',
        unassigned: result.unassigned,
        conflictPageId: result.conflictPageId,
        tag: entry.tag,
        held: ctx.analysis().held,
      };
    }),
    resolveConflict: (id, choice) => ctx.run('tag-resolve', () => ctx.resolveConflictInner(id, choice)),
    list: () => {
      const counts = ctx.analysis();
      return ctx.tags()
        .map((tag) => ({ ...tag, assignedCount: counts.countFor(tag.id) }))
        .sort((a, b) => Number(a.deleted) - Number(b.deleted)
          || a.name.localeCompare(b.name));
    },
    get: (id) => S.entries.get(id)?.tag ?? null,
    heldIssues: () => ctx.analysis().held,
    unknownIds: () => ctx.unknownReferencedIds(),
    conflictFor: (id) => S.conflicts.get(id) ?? null,
    conflicts: () => [...S.conflicts.entries()]
      .map(([id, conflict]) => ({ id, ...conflict })),
    // A page edit that newly assigns a known tombstone is held
    // before upload. A pre-existing assignment is preserved and
    // never traps ordinary editing of that page.
    newlyAssignedDeletedIds: (page, basePage) => {
      const baseTags = new Set(basePage?.tags ?? []);
      return (page.tags ?? []).filter((id) =>
        !baseTags.has(id) && S.entries.get(id)?.tag.deleted);
    },
    exportState: () => ({
      entries: [...S.entries.values()],
      unresolved: [...S.unresolved],
      pendingUnknown: [...S.pendingUnknown],
      conflicts: [...S.conflicts.entries()],
    }),
    importState: (state) => {
      S.entries = new Map((state?.entries ?? [])
        .filter((entry) => entry?.tag?.id && entry?.rev)
        .map((entry) => [entry.tag.id, {
          tag: normalizeTag(entry.tag), rev: entry.rev,
          id: typeof entry.id === 'string' && entry.id ? entry.id : null,
        }]));
      S.unresolved = new Set(state?.unresolved ?? []);
      S.pendingUnknown = new Set(state?.pendingUnknown ?? []);
      S.conflicts = new Map(state?.conflicts ?? []);
    },
  };
}
