// PIXIE ui/app/sync/events: Settings opener and conflict event wiring.
// Installed last by sync-operations.mjs, after every operation it
// can trigger exists on ctx. Installed on shared ctx/S.

export function installSyncEvents(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
el['sync-now'].addEventListener('click', () => { void ctx.syncNow(); });
el['close-settings'].addEventListener('click', () => {
  S.activeView = 'home';
  ctx.renderViewChrome();
  // Settings is reached from the sidebar's Account row, so that is where
  // focus goes back to. On a phone the drawer is closed by then, so the
  // list title, which opens it, takes the focus instead of the body.
  const account = document.querySelector('.sb-user');
  if (account && account.offsetParent) account.focus();
  else el['open-nav']?.focus();
});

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
