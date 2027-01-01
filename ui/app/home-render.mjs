// PIXIE ui/app/home-render: Home outline + focused-page rendering and current edited page.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { summarizePageConflict } from '../../features/pages/conflict-summary.mjs';
import { partitionVisiblePages } from '../../features/pages/page-library.mjs';

export function installHomeRender(ctx) {
  const { el, session, dropboxAuth, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
function render() {
  // Focus preservation: rebuilding the focused control drops focus to
  // <body> in this task, and disabling it drops focus in a later task
  // (Blink moves focus after the element becomes disabled), so neither
  // case can be judged by reading document.activeElement after the
  // change. Remember the control here, then restore it once it exists,
  // is enabled, and nothing else has taken focus deliberately.
  const focusedId = document.activeElement?.id || null;
  const signedIn = isSignedIn();
  const localPages = session.listLocal();
  const pages = partitionVisiblePages(localPages).all;
  // The picture is Home: every render hands it the pages and tags this pass
  // read, so a change made anywhere in the app reaches the dots. The same two
  // lists stand on the UI state, because the page screen and the picture's own
  // panels read them from there.
  S.pages = pages;
  S.tags = session.listTags();
  // The filter the picture is standing in - a tag a tap asked for - travels with
  // the pages, so a change made anywhere in the app keeps it.
  ctx.picture?.render({ pages: S.pages, tags: S.tags, filters: S.pictureFilter ?? {} });
  if (S.selectedId && !pages.some((page) => page.id === S.selectedId)) S.selectedId = pages[0]?.id ?? null;
  if (!S.selectedId && pages.length) S.selectedId = pages[0].id;
  const page = ctx.selectedPage();
  if (S.focusedPageId && !localPages.some(
    (candidate) => candidate.id === S.focusedPageId && !candidate.deleted)) {
    S.focusedPageId = null;
  }
  // The picture owns Home and the page screen: nothing of the old page bar,
  // editor or outline is drawn here any more.
  if (S.focusedPageId) S.selectedId = S.focusedPageId;
  const status = ctx.currentStatus();
  ctx.setText(el['page-state'], ctx.pageState(page, localPages, status));
  // The pill is the one status live region; the per-second
  // retry countdown must not chatter through it.
  el['sync-pill'].setAttribute('aria-live',
    S.syncActivity?.kind === 'retrying' ? 'off' : 'polite');
  ctx.setText(el['sync-pill'], status.pill);
  const conflict = page && session.conflictFor(page.id);
  el['conflict-panel'].hidden = !conflict;
  if (conflict && !S.conflictWasVisible) {
    // The choice is the most important decision on the page:
    // announce via the alert note and land focus on its heading.
    queueMicrotask(() => el['conflict-h']?.focus());
  }
  if (!conflict && S.conflictWasVisible
    && (document.activeElement === document.body
      || el['conflict-panel'].contains(document.activeElement))) {
    queueMicrotask(() => el['page-state']?.focus());
  }
  S.conflictWasVisible = Boolean(conflict);
  if (conflict) {
    const relationConflict = ['parent-cycle', 'missing-parent', 'deleted-parent']
      .includes(conflict.reason);
    const tagConflict = conflict.reason === 'tag-deleted';
    el['conflict-note'].textContent = tagConflict
      ? 'This edit newly assigns a tag that was deleted. Nothing was uploaded and the assignment is preserved locally; restore the tag in Settings > Tags, or unassign it from the row edit bar and sync.'
      : relationConflict
      ? 'This move would create a parent cycle or point to a missing/deleted parent. Nothing was uploaded; use the row edit bar move action, then Sync now.'
      : conflict.remote
        ? 'The cloud changed while you edited. Both versions are preserved.'
        : 'This page was permanently removed from OneDrive. Nothing was uploaded or resurrected.';
    let summary;
    try {
      summary = summarizePageConflict(page, conflict.remote ?? null, {
        pages: localPages,
        tags: session.listTags(),
      });
    } catch {
      // A summary failure must never abort render before
      // Settings tabs/Diagnostics are built, or strand the
      // explicit choice behind a stuck Syncing header.
      const fallback = (version) => version
        ? `Title: ${version.title || '(empty)'}; Text: ${version.lines?.join(' / ').trim() || '(empty)'}; Deleted: ${version.deleted ? 'Yes' : 'No'}`
        : 'Permanently removed from OneDrive.';
      summary = { local: fallback(page), cloud: fallback(conflict.remote) };
    }
    el['conflict-local'].textContent = summary.local;
    el['conflict-cloud'].textContent = summary.cloud;
    el['conflict-cloud-use'].hidden = relationConflict || tagConflict || !conflict.remote;
    el['conflict-accept-delete'].hidden = relationConflict || tagConflict || Boolean(conflict.remote);
    el['conflict-mine'].textContent = tagConflict
      ? 'Unassign deleted tag and sync'
      : relationConflict
      ? 'Move to Root and sync'
      : conflict.remote ? 'Use edited page as final' : 'Restore my version';
    const resolutionQueued = Boolean(S.queuedResolvePage);
    el['conflict-mine'].disabled = resolutionQueued;
    el['conflict-cloud-use'].disabled = resolutionQueued;
    el['conflict-accept-delete'].disabled = resolutionQueued;
  }
  ctx.renderAccountQuarantine();
  // Per-provider quarantine: a Dropbox quarantine pauses only
  // the mirror; a Microsoft quarantine pauses sync/automation
  // and the mirror. The gate inside the lock is the authority;
  // these disabled states only mirror it.
  const microsoftQuarantined = Boolean(accountBinding.quarantineFor('microsoft'));
  el['sync-now'].disabled = !signedIn || S.syncing || microsoftQuarantined || S.quarantineResolving;
  ctx.setText(el.diagnostics, S.lastMetrics);
  ctx.renderSyncHistory();
  ctx.renderSettings();
  ctx.renderTagsPanel();
  const focusedControl = focusedId ? document.getElementById(focusedId) : null;
  if (focusedControl?.disabled) {
    // Still in the DOM and just disabled: focus is about to move to
    // <body> on its own, so hold the id and restore after that move.
    S.pendingFocusId = focusedId;
  } else if (document.activeElement === document.body) {
    restoreFocus(focusedId ?? S.pendingFocusId);
  }
  if (S.pendingFocusId) setTimeout(() => restoreFocus(), 0);
}

// Restore keyboard focus to one control after a render replaced or
// disabled it. A control that is still disabled keeps its id pending so
// the render that enables it restores it; anything else that took focus
// in the meantime (a conflict heading, the page-state note, another
// control the user moved to) is never stolen back.
function restoreFocus(candidateId = null) {
  const id = candidateId ?? S.pendingFocusId;
  if (!id) return;
  const clear = () => { if (S.pendingFocusId === id) S.pendingFocusId = null; };
  const target = document.getElementById(id);
  if (!target || target.closest('[hidden]')) { clear(); return; }
  if (target.disabled) { S.pendingFocusId = id; return; }
  if (document.activeElement === target) { clear(); return; }
  if (document.activeElement !== document.body) { clear(); return; }
  target.focus();
  clear();
}

function currentEditedPage() {
  // The page the reader is standing on: the one open in the picture's own page
  // screen, or the one selected when no page is open. A conflict is resolved for
  // that page, so it has to be the page the screen is showing.
  const id = ctx.panels?.shownPage?.() ?? S.focusedPageId ?? S.selectedId ?? null;
  if (!id) return null;
  return session.getLocal?.(id) ?? session.listLocal().find((page) => page.id === id) ?? null;
}
  Object.assign(ctx, { currentEditedPage, render });
}
