// PIXIE ui/app/home-render: Home outline + focused-page rendering and current edited page.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.
import { pageTitle, partitionVisiblePages } from '../../features/pages/page-library.mjs';
import { buildOutlineRows } from '../../features/pages/outline-model.mjs';
import { buildOutlineActionState } from '../../features/pages/outline-actions.mjs';
import { renderHomeOutline } from '../outline/home-outline.mjs';
import { deletedPageRows } from '../../features/pages/deleted-pages-model.mjs';
import { renderDeletedPages } from '../settings/deleted-pages.mjs';

import { summarizePageConflict } from '../../features/pages/conflict-summary.mjs';

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installHomeRender(ctx) {
  const { el, session, dropboxAuth, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
function render() {
  // Focus preservation: disabling or rebuilding the focused
  // control drops keyboard focus to <body>. Remember it, and
  // restore once it is enabled/visible again in a later render.
  const focusedId = document.activeElement?.id || null;
  const signedIn = isSignedIn();
  const localPages = session.listLocal();
  const pages = partitionVisiblePages(localPages).all;
  if (S.selectedId && !pages.some((page) => page.id === S.selectedId)) S.selectedId = pages[0]?.id ?? null;
  if (!S.selectedId && pages.length) S.selectedId = pages[0].id;
  const page = ctx.selectedPage();
  if (S.focusedPageId && !localPages.some(
    (candidate) => candidate.id === S.focusedPageId && !candidate.deleted)) {
    S.focusedPageId = null;
  }
  el['focused-page-bar'].hidden = !S.focusedPageId;
  el['focused-editor'].hidden = !S.focusedPageId;
  if (S.focusedPageId) S.selectedId = S.focusedPageId;
  if (S.focusedPageId) {
    const focused = localPages.find((candidate) => candidate.id === S.focusedPageId);
    ctx.setText(el['focused-page-title'], focused ? pageTitle(focused) : '');
  }
  if (S.outlineSelectedId && !localPages.some(
    (candidate) => candidate.id === S.outlineSelectedId && !candidate.deleted)) {
    S.outlineSelectedId = null;
    S.outlinePanel = null;
  }
  renderHomeOutline(el['home-outline'],
    buildOutlineRows(localPages, session.listTags(), { focusId: S.focusedPageId }), {
      selectedId: S.outlineSelectedId,
      focusedId: S.focusedPageId,
      actionState: S.outlineSelectedId
        ? buildOutlineActionState(localPages, S.outlineSelectedId, session.listTags())
        : null,
      panel: S.outlinePanel,
      onSelect: (id) => {
        S.outlineSelectedId = S.outlineSelectedId === id ? null : id;
        S.outlinePanel = null;
        render();
      },
      onOpen: (id) => {
        S.selectedId = id;
        S.focusedPageId = id;
        S.outlinePanel = null;
        render();
        el['page-title'].focus();
      },
      onAction: (action, argument) => {
        if (S.outlineSelectedId) {
          ctx.applyOutlineAction(S.outlineSelectedId, action, argument);
        }
      },
    });
  const editingPage = S.focusedPageId
    ? localPages.find((candidate) => candidate.id === S.focusedPageId) ?? null
    : null;
  if (editingPage) {
    if (document.activeElement !== el['page-title']) ctx.setValue(el['page-title'], editingPage.title ?? '');
    if (document.activeElement !== el['page-text']) ctx.setValue(el['page-text'], editingPage.lines.join(' '));
    if (document.activeElement !== el['page-date']) ctx.setValue(el['page-date'], ctx.dateInputValue(editingPage.date));
    if (document.activeElement !== el['page-reminder']) ctx.setValue(el['page-reminder'], ctx.reminderInputValue(editingPage.reminderAt));
  }
  el['page-date'].disabled = !editingPage;
  el['page-reminder'].disabled = !editingPage;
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
  const anyQuarantined = accountBinding.quarantines().length > 0;
  el['sync-now'].disabled = !signedIn || S.syncing || microsoftQuarantined || S.quarantineResolving;
  el['refresh-devices'].disabled = !signedIn || S.syncing || microsoftQuarantined;
  el.snapshot.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el.cleanup.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el['automation-run'].disabled = !signedIn || S.syncing || microsoftQuarantined || S.quarantineResolving;
  const selectedCard = S.cards.find((card) => card.deviceId === el['device-list'].value);
  el['device-list'].disabled = !signedIn || !S.cards.length;
  el.deactivate.disabled = !signedIn || !selectedCard?.active;
  el.reactivate.disabled = !signedIn || !selectedCard || selectedCard.active;
  el['dropbox-connect'].disabled = !dropboxAuth.configured || dropboxAuth.isSignedIn();
  el['dropbox-mirror'].disabled = !dropboxAuth.isSignedIn() || !signedIn || S.mirrorRunning || anyQuarantined || S.quarantineResolving;
  el['dropbox-sign-out'].disabled = !dropboxAuth.isSignedIn();
  ctx.setText(el.diagnostics, S.lastMetrics);
  ctx.renderSyncHistory();
  renderDeletedPages(el['deleted-list'], deletedPageRows(localPages, session.absentIds()), {
    busy: S.syncing || S.quarantineResolving,
    signedIn: signedIn && !microsoftQuarantined,
    onRestore: ctx.restoreDeletedPage,
    onFinalDelete: ctx.finalDeletePage,
  });
  ctx.renderSettings();
  ctx.renderTagsPanel();
  const focusTargetId = document.activeElement === document.body
    ? (focusedId || S.pendingFocusId) : null;
  if (focusTargetId) {
    const target = document.getElementById(focusTargetId);
    if (target && !target.disabled && !target.closest('[hidden]')) {
      target.focus();
      S.pendingFocusId = null;
    } else if (target && target.closest('[hidden]')) {
      S.pendingFocusId = null;
    } else {
      S.pendingFocusId = focusTargetId;
    }
  }
}

function currentEditedPage() {
  if (!S.focusedPageId) return ctx.selectedPage();
  const page = session.getLocal(S.focusedPageId);
  if (!page) return null;
  return {
    ...page,
    title: el['page-title'].value,
    lines: el['page-text'].value ? [el['page-text'].value] : [''],
    // Icon/parent/order/tags change only through the row edit
    // bar or are preserved exactly; focused editor owns
    // title/text/date/reminder only.
    date: el['page-date'].value === ctx.dateInputValue(page.date)
      ? page.date : (el['page-date'].value || null),
    reminderAt: el['page-reminder'].value === ctx.reminderInputValue(page.reminderAt)
      ? page.reminderAt
      : (el['page-reminder'].value
        ? new Date(el['page-reminder'].value).toISOString() : null),
  };
}
  Object.assign(ctx, { currentEditedPage, render });
}
