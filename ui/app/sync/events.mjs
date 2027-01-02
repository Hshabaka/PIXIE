// PIXIE ui/app/sync/events: Settings opener and conflict event wiring.
// Installed last by sync-operations.mjs, after every operation it
// can trigger exists on ctx. Installed on shared ctx/S.

// ctx-contract: requires=closeSettings,currentEditedPage,el,persist,resolve,selectedPage,session,state,syncNow install-requires=el,session,state provides=-
export function installSyncEvents(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
el['sync-now'].addEventListener('click', () => { void ctx.syncNow(); });
el['close-settings'].addEventListener('click', () => ctx.closeSettings());
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && S.settingsOpen) { event.preventDefault(); ctx.closeSettings(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!S.settingsOpen) return;
  const popup = el['settings-popup'];
  if (popup.contains(event.target) || event.target.closest('.sb-user')) return;
  ctx.closeSettings();
}, true);

el['conflict-mine'].addEventListener('click', () => {
  const page = ctx.currentEditedPage();
  const conflict = page && session.conflictFor(page.id);
  if (conflict?.reason === 'tag-deleted') {
    const deletedIds = new Set(conflict.conflicts.map((item) => item.tagId));
    session.setLocal({
      ...page, tags: page.tags.filter((id) => !deletedIds.has(id)),
    });
    ctx.persist();
    void ctx.syncNow();
    return;
  }
  if (conflict && ['parent-cycle', 'missing-parent', 'deleted-parent'].includes(conflict.reason)) {
    session.setLocal({ ...page, parentId: null });
    ctx.persist();
    void ctx.syncNow();
    return;
  }
  void ctx.resolve(page);
});
el['conflict-cloud-use'].addEventListener('click', () => {
  const page = ctx.selectedPage();
  const conflict = page && session.conflictFor(page.id);
  if (conflict?.remote) void ctx.resolve(conflict.remote);
});
el['conflict-accept-delete'].addEventListener('click', () => {
  const page = ctx.currentEditedPage();
  if (page) void ctx.resolve({ ...page, deleted: true });
});

}
