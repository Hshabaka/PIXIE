// PIXIE ui/app/nav-render: the navigation layer. It owns the one nav state
// (sidebar open, mobile mode, the scope the list is showing), draws the
// sidebar, the bottom bar and the hashtag list, and moves pages between
// folders when one is dropped. Installed by ui/app.mjs with the shared ctx
// and S; it never writes storage itself.
import { pagesInScope, scopeTitle } from '../../features/pages/page-scope.mjs';
import { renderSidebar } from '../nav/sidebar.mjs';
import { renderBottomBar } from '../nav/bottom-bar.mjs';
import { renderHashtagList } from '../nav/hashtag-list.mjs';
import { createIcon } from '../icons.mjs';
import { createPicker } from '../settings/picker.mjs';
import { TAG_ICONS } from '../../features/theme/theme-model.mjs';

// ctx-contract: requires=auth,currentStatus,deletePage,el,isSignedIn,persist,renameLine,render,renderSettings,renderViewChrome,scheduleAutoSync,session,state install-requires=el,isSignedIn,session,state provides=closePage,closeSettings,isWide,openPage,openSettings,renderNav
export function installNavRender(ctx) {
  const { el, session, isSignedIn } = ctx;
  const S = ctx.state;

  // Settings is a popup over the work area: opening or closing it never
  // touches the open page, the scope, or the search, so the context the
  // user left is the context they return to.
  function openSettings(section) {
    S.activeSection = section;
    S.settingsOpen = true;
    ctx.renderSettings();
    document.querySelector(`#settings-tab-${section}`)?.focus();
  }

  // The popup closes on its own button, on Escape and on a press outside it.
  // Focus returns to the Account row it was opened from, or to the list
  // title when the drawer that holds it is closed.
  function closeSettings() {
    if (!S.settingsOpen) return;
    S.settingsOpen = false;
    ctx.renderViewChrome();
    const back = el['page-back'];
    if (S.openPageId && back && back.offsetParent) { back.focus(); return; }
    const account = document.querySelector('.sb-user');
    if (account && account.offsetParent) account.focus();
    else el['open-nav']?.focus();
  }

  function scopeIsValid(model) {
    const scope = S.nav.scope;
    if (scope.kind === 'folder') return model.folders.some((folder) => folder.id === scope.id);
    if (scope.kind === 'hashtag') return model.hashtags.some((tag) => tag.id === scope.id);
    if (scope.kind === 'tasks') {
      return !scope.id || model.hashtags.some((tag) => tag.id === scope.id);
    }
    return true;
  }

  const isWide = () => typeof window.matchMedia === 'function'
    && window.matchMedia('(min-width: 56.25rem)').matches;

  function openPage(id) {
    if (S.openPageId !== id) {
      S.openPageId = id;
      // One history entry per opened page, so the phone/browser back
      // button returns to the list (or the previous page) instead of
      // leaving the app.
      try { window.history.pushState({ pixieOpenPage: id }, ''); } catch { /* no history */ }
    }
    S.nav.menuId = null;
    S.lineMenuId = null;
    if (!isWide()) S.nav.open = false;
    ctx.render();
  }

  function closePage() {
    if (!S.openPageId) return;
    if (window.history.state?.pixieOpenPage === S.openPageId) {
      window.history.back();
      return;
    }
    S.openPageId = null;
    ctx.render();
  }

  window.addEventListener('popstate', (event) => {
    const id = event.state?.pixieOpenPage ?? null;
    if (id === S.openPageId) return;
    S.openPageId = id;
    S.nav.menuId = null;
    S.lineMenuId = null;
    ctx.render();
  });

  function setScope(scope) {
    S.nav.scope = scope;
    S.nav.menuId = null;
    if (S.openPageId) {
      S.openPageId = null;
      // The scope change already left the page; the history entry must
      // not resurrect it on a later back press.
      try {
        if (window.history.state?.pixieOpenPage) {
          window.history.replaceState(null, '');
        }
      } catch { /* no history */ }
    }
    if (scope.kind === 'folder') S.nav.lastFolderId = scope.id;
    // On a phone the drawer has done its job once a scope is picked; the
    // list it chose must be the thing on screen.
    if (!isWide()) S.nav.open = false;
    ctx.render();
  }

  function selectScope(scope) {
    if (scope.kind === 'hashtag' && S.nav.mode === 'tasks') {
      setScope({ kind: 'tasks', id: scope.id });
      return;
    }
    if (scope.kind === 'hashtag') S.nav.mode = 'hashtags';
    if (scope.kind === 'folder' || scope.kind === 'home') S.nav.mode = 'notes';
    setScope(scope);
  }

  function pickMode(mode) {
    S.nav.mode = mode;
    if (mode === 'hashtags') { setScope({ kind: 'hashtags', id: null }); return; }
    if (mode === 'tasks') { setScope({ kind: 'tasks', id: null }); return; }
    const folderId = S.nav.lastFolderId;
    const local = session.listLocal();
    const folder = folderId
      ? local.find((page) => page && !page.deleted && page.id === folderId) : null;
    const hasFolder = Boolean(folder && (folder.isFolder === true
      || local.some((page) => page && !page.deleted && page.parentId === folderId)));
    setScope(hasFolder ? { kind: 'folder', id: folderId } : { kind: 'home', id: null });
  }

  // A page dropped on a folder moves into it; dropped on Home it leaves the
  // folder. The parent chain is walked first, so a folder can never be moved
  // inside its own child.
  function movePage(pageId, folderId) {
    const page = session.getLocal(pageId);
    if (!page || page.deleted) return;
    let cursor = folderId;
    const seen = new Set();
    while (cursor) {
      if (cursor === pageId || seen.has(cursor)) return;
      seen.add(cursor);
      cursor = session.getLocal(cursor)?.parentId ?? null;
    }
    session.setLocal({ ...page, parentId: folderId ?? null });
    S.nav.menuId = null;
    ctx.persist();
    ctx.render();
    if (isSignedIn()) ctx.scheduleAutoSync();
  }

  function moveOrder(pageId, delta) {
    const roots = session.listLocal()
      .filter((page) => page && !page.deleted && !page.parentId)
      .sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
    const index = roots.findIndex((page) => page.id === pageId);
    const other = roots[index + delta];
    if (index < 0 || !other) { S.nav.menuId = null; ctx.render(); return; }
    const page = roots[index];
    session.setLocal({ ...page, order: other.order ?? 0 });
    session.setLocal({ ...other, order: page.order ?? 0 });
    S.nav.menuId = null;
    ctx.persist();
    ctx.render();
    if (isSignedIn()) ctx.scheduleAutoSync();
  }

  // Dropping between two rows sets the page's order inside that parent: one
  // write with an order that sits between its new neighbours, so no other
  // page has to be rewritten. Dropping on a folder or on Home is the same
  // write with a new parentId.
  function reorderPage(pageId, anchorId, before) {
    const page = session.getLocal(pageId);
    const anchor = session.getLocal(anchorId);
    if (!page || page.deleted || !anchor || anchor.deleted) return;
    const parentId = anchor.parentId ?? null;
    // The same guard as a move: a folder can never land inside its own tree.
    let cursor = parentId;
    const seen = new Set();
    while (cursor) {
      if (cursor === pageId || seen.has(cursor)) return;
      seen.add(cursor);
      cursor = session.getLocal(cursor)?.parentId ?? null;
    }
    const siblings = session.listLocal()
      .filter((entry) => entry && !entry.deleted && entry.id !== pageId
        && (entry.parentId ?? null) === parentId)
      .sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
    const index = siblings.findIndex((entry) => entry.id === anchorId);
    const at = before ? index : index + 1;
    const previous = siblings[at - 1];
    const next = siblings[at];
    let order = 0;
    if (previous && next) order = ((previous.order ?? 0) + (next.order ?? 0)) / 2;
    else if (previous) order = (previous.order ?? 0) + 1;
    else if (next) order = (next.order ?? 0) - 1;
    session.setLocal({ ...page, parentId, order });
    S.nav.menuId = null;
    ctx.persist();
    ctx.render();
    if (isSignedIn()) ctx.scheduleAutoSync();
  }

  function setFolderIcon(pageId, value) {
    const page = session.getLocal(pageId);
    S.nav.iconForId = null;
    if (!page || page.deleted) { ctx.render(); return; }
    session.setLocal({ ...page, icon: value || null });
    ctx.persist();
    ctx.render();
    if (isSignedIn()) ctx.scheduleAutoSync();
  }

  const folderIconPicker = createPicker({
    id: 'folder-icon-button',
    label: 'Folder icon',
    columns: 6,
    items: [{ value: '', label: 'None' }, ...TAG_ICONS.map((name) => ({
      value: name, icon: name, label: name,
    }))],
    onSelect: (value) => setFolderIcon(S.nav.iconForId, value),
  });

  function renameDone(pageId, value) {
    S.editingLineId = null;
    if (value === null) { ctx.render(); return; }
    ctx.renameLine(pageId, value);
  }

  function renderNav(model) {
    const scope = scopeIsValid(model) ? S.nav.scope : { kind: 'home', id: null };
    S.nav.scope = scope;
    const searching = Boolean(S.searchQuery?.trim());
    const rows = pagesInScope({
      pages: session.listLocal(), model, scope, query: S.searchQuery,
    });
    if (el['folder-switch']) {
      el['folder-switch'].disabled = false;
      el['folder-switch'].hidden = S.nav.mode !== 'notes';
    }
    const wide = isWide();
    if (wide && !S.nav.open && !S.nav.touched) S.nav.open = true;
    // Pinned on a wide screen means the column stays open and unfolded,
    // whatever collapse or drawer state came before it.
    if (wide && S.nav.pinned) { S.nav.open = true; S.nav.folded = false; }
    if (!wide) S.nav.folded = false;
    if (el['sidebar']) {
      el['sidebar'].hidden = !S.nav.open;
      el['sidebar'].classList.toggle('is-folded', Boolean(S.nav.folded));
      el['sidebar'].classList.toggle('is-pinned', Boolean(S.nav.pinned));
    }
    if (el['open-nav']) {
      // The shell has no chrome buttons: on a phone the list title is the
      // way into the drawer, and on a wide screen the column is simply open.
      el['open-nav'].disabled = wide;
      el['open-nav'].setAttribute('aria-expanded', String(Boolean(S.nav.open && !S.nav.folded)));
    }
    if (el['nav-toggle']) {
      // A phone has no visible way into the drawer without this: one toggle
      // at the head of the work area, the only sidebar control on a phone.
      // On a wide screen the column carries its own pin and collapse buttons.
      el['nav-toggle'].hidden = wide;
      el['nav-toggle'].disabled = wide;
      el['nav-toggle'].setAttribute('aria-expanded', String(Boolean(S.nav.open)));
      el['nav-toggle'].setAttribute('aria-label', S.nav.open ? 'Close navigation' : 'Open navigation');
    }
    if (el['sidebar-scrim']) el['sidebar-scrim'].hidden = !(S.nav.open && !wide);
    el['home-view']?.classList.toggle('is-home-empty', scope.kind === 'home' && !rows.length);
    const status = ctx.currentStatus();
    renderSidebar(el['sidebar-nav'], {
      model, nav: S.nav, scope, editingId: S.editingLineId,
      iconPicker: folderIconPicker, iconPickerId: S.nav.iconForId,
      account: ctx.auth?.accountProfile?.() ?? null,
      sync: { kind: status.kind, text: status.pill },
    }, {
      onSelect: selectScope,
      onOpen: openPage,
      onMenu: (id) => {
        S.nav.menuId = S.nav.menuId === id ? null : id;
        ctx.render();
      },
      onRename: (id) => { S.editingLineId = id; S.nav.menuId = null; ctx.render(); },
      onRenameDone: renameDone,
      onMove: moveOrder,
      onDelete: (id) => { S.nav.menuId = null; ctx.deletePage(id); },
      onIcon: (id) => {
        S.nav.iconForId = S.nav.iconForId === id ? null : id;
        S.nav.menuId = null;
        ctx.render();
      },
      onDragEnd: (fromId, target) => {
        if (!fromId) return;
        if (target.kind === 'home') { movePage(fromId, null); return; }
        if (target.kind === 'folder') { movePage(fromId, target.scope); return; }
        reorderPage(fromId, target.scope, target.before);
      },
      onDrop: movePage,
      onPin: () => {
        S.nav.pinned = !S.nav.pinned;
        if (S.nav.pinned && isWide()) { S.nav.open = true; S.nav.folded = false; }
        ctx.persist();
        ctx.render();
      },
      onCollapse: () => {
        if (S.nav.pinned && isWide()) return;
        S.nav.touched = true;
        if (isWide()) { S.nav.folded = !S.nav.folded; } else { S.nav.open = false; }
        ctx.render();
      },
      onToggleFolder: (id) => {
        S.nav.collapsed = { ...(S.nav.collapsed ?? {}) };
        if (S.nav.collapsed[id]) delete S.nav.collapsed[id];
        else S.nav.collapsed[id] = true;
        ctx.persist();
        ctx.render();
      },
      onAddFolder: () => {
        const page = session.createLocalPage({ title: 'New folder' });
        session.setLocal({ ...page, isFolder: true });
        S.editingLineId = page.id;
        S.nav.scope = { kind: 'home', id: null };
        S.nav.mode = 'notes';
        ctx.persist();
        ctx.render();
        if (isSignedIn()) ctx.scheduleAutoSync();
      },
      onAddTag: () => openSettings('tags'),
      onUser: () => openSettings('account'),
      onTheme: () => openSettings('theme'),
    });
    renderBottomBar(el['bottom-bar'], { mode: S.nav.mode }, pickMode);
    renderHashtagList(el['hashtag-lines'], {
      hashtags: model.hashtags, selectedId: scope.id,
    }, (id) => selectScope({ kind: 'hashtag', id }));
    const hero = scope.kind === 'hashtag' && !searching;
    if (el['hero-tile']) {
      el['hero-tile'].hidden = !hero;
      if (hero && !el['hero-tile'].dataset.painted) {
        el['hero-tile'].append(createIcon('tag'));
        el['hero-tile'].dataset.painted = '1';
      }
    }
    if (el['hero-sub']) {
      el['hero-sub'].hidden = !hero;
      if (hero) el['hero-sub'].textContent = `Everything tagged ${scopeTitle({ model, scope })}, across every folder`;
    }
    el['work-head']?.classList.toggle('is-hero', hero);
    if (el['list-title']) {
      el['list-title'].textContent = searching
        ? 'Search' : scopeTitle({ model, scope });
      el['list-title'].classList.toggle('is-hero', hero);
    }
    if (el['home-input-mention']) el['home-input-mention'].disabled = false;
    if (el['list-count']) {
      const shown = !searching && scope.kind === 'hashtags'
        ? model.hashtags.length : rows.length;
      el['list-count'].textContent = shown ? String(shown) : '';
      el['list-count'].hidden = !shown;
    }
    // One visibility decision for the list area, made here from the scope
    // (and search) alone. The page pane may cover it on a phone, but no
    // other render pass rewrites these flags.
    if (el['home-lines']) {
      el['home-lines'].hidden = !searching && scope.kind === 'hashtags';
    }
    if (el['hashtag-lines']) {
      el['hashtag-lines'].hidden = searching || scope.kind !== 'hashtags';
    }
    if (el['home-input']) {
      // Creating is available in every page scope and lands in that scope;
      // only the hashtag index and an active search have no creation home.
      el['home-input'].hidden = searching || scope.kind === 'hashtags';
    }
  }

  el['nav-toggle']?.addEventListener('click', () => {
    if (isWide()) return;
    S.nav.touched = true;
    S.nav.menuId = null;
    S.nav.open = !S.nav.open;
    ctx.render();
  });
  el['open-nav']?.addEventListener('click', () => {
    if (isWide()) return;
    S.nav.touched = true;
    S.nav.menuId = null;
    S.nav.open = !S.nav.open;
    ctx.render();
  });
  el['folder-switch']?.addEventListener('click', () => {
    S.nav.open = true;
    S.nav.folded = false;
    S.nav.touched = true;
    ctx.render();
  });
  el['home-input-mention']?.addEventListener('click', () => {
    const field = el['home-new-line'];
    if (!field) return;
    const at = field.selectionStart ?? field.value.length;
    field.value = `${field.value.slice(0, at)}@${field.value.slice(at)}`;
    field.focus();
    field.setSelectionRange(at + 1, at + 1);
  });
  el['sidebar-scrim']?.addEventListener('click', () => {
    if (S.nav.pinned && isWide()) return;
    S.nav.open = false;
    S.nav.menuId = null;
    ctx.render();
  });

  // Crossing the desktop breakpoint re-decides the panes (three across,
  // or one) without waiting for the next edit.
  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia('(min-width: 56.25rem)');
    query.addEventListener?.('change', () => ctx.render());
  }

  Object.assign(ctx, {
    renderNav, openPage, closePage, openSettings, closeSettings, isWide,
  });
}
