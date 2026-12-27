// PIXIE ui/app/sync/events: Home/user-menu/conflict event wiring.
// Installed last by sync-operations.mjs, after every operation it
// can trigger exists on ctx. Installed on shared ctx/S.

export function installSyncEvents(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
el['focused-back'].addEventListener('click', () => {
  S.focusedPageId = null;
  ctx.render();
});
el['user-menu-button'].addEventListener('click', (event) => {
  event.stopPropagation();
  S.userMenuOpen = !S.userMenuOpen;
  ctx.renderViewChrome();
});
el['user-menu'].addEventListener('click', (event) => event.stopPropagation());
document.querySelector('.user-menu-wrap').addEventListener('focusout', (event) => {
  if (!S.userMenuOpen || event.currentTarget.contains(event.relatedTarget)) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
});
document.addEventListener('click', (event) => {
  if (!S.userMenuOpen || event.target.closest?.('.user-menu-wrap')) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !S.userMenuOpen) return;
  S.userMenuOpen = false;
  ctx.renderViewChrome();
  el['user-menu-button'].focus();
});
el['open-settings'].addEventListener('click', () => {
  S.activeView = 'settings';
  S.userMenuOpen = false;
  // Signature-stable, so this is cheap; it guarantees the
  // left tabs exist even if an earlier full render stopped
  // before Settings, instead of showing offset content with
  // an empty rail. Still independent of sync state.
  ctx.renderSettings();
  document.querySelector(`#settings-tab-${S.activeSection}`)?.focus();
});
el['close-settings'].addEventListener('click', () => {
  S.activeView = 'home';
  ctx.renderViewChrome();
  el['user-menu-button'].focus();
});

el['page-title'].addEventListener('input', ctx.scheduleSave);
el['page-text'].addEventListener('input', ctx.scheduleSave);
el['page-date'].addEventListener('change', ctx.scheduleSave);
el['page-reminder'].addEventListener('change', ctx.scheduleSave);
el['sync-now'].addEventListener('click', () => { void ctx.syncNow(); });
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
