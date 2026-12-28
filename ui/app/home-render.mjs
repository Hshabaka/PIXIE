// PIXIE ui/app/home-render: Home outline + focused-page rendering and current edited page.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.
import { pageTitle, partitionVisiblePages } from '../../features/pages/page-library.mjs';
import { buildOutlineRows } from '../../features/pages/outline-model.mjs';
import { buildOutlineActionState } from '../../features/pages/outline-actions.mjs';
import { renderHomeOutline } from '../outline/home-outline.mjs';
import { renderPageView } from '../page/page-view.mjs';
import { buildGraph } from '../../features/graph/graph-edges.mjs';
import { renderGraph } from '../graph/graph-view.mjs';
import { tagOwnsPageDate } from '../../features/pages/field-values.mjs';
import { isolateControlState } from '../../features/graph/graph-isolate-control.mjs';

import { summarizePageConflict } from '../../features/pages/conflict-summary.mjs';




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
  if (S.selectedId && !pages.some((page) => page.id === S.selectedId)) S.selectedId = pages[0]?.id ?? null;
  if (!S.selectedId && pages.length) S.selectedId = pages[0].id;
  const page = ctx.selectedPage();
  if (S.focusedPageId && !localPages.some(
    (candidate) => candidate.id === S.focusedPageId && !candidate.deleted)) {
    S.focusedPageId = null;
  }
  el['focused-page-bar'].hidden = !S.focusedPageId;
  el['focused-editor'].hidden = !(S.focusedPageId && S.pageEditing);
  if (!S.focusedPageId) S.pageEditing = false;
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
  const outlineRows = buildOutlineRows(localPages, session.listTags(), { focusId: S.focusedPageId });
  // The graph is Home: pages and their tags, with the parent tree as
  // the backbone. The same rows also feed the Outliner, which is the
  // side tree on a desktop and its own screen on a phone.
  const graph = buildGraph(localPages, session.listTags(),
    { kinds: S.graphKinds ?? ['parent', 'tag'] });
  // Home is shown before the graph is measured: a hidden card reports
  // no width, and a picture laid out for zero width never fits.
  el['home-graph'].hidden = Boolean(S.focusedPageId);
  el['outliner-panel'].hidden = Boolean(S.focusedPageId);
  const graphSelected = S.graphSelectedId ?? S.selectedId ?? null;
  // ISOLATE acts on the selected node: it keeps that node's chain, subtree and
  // tags on screen, and a second press brings the whole picture back. The
  // control is updated the moment a dot is tapped, and the press reads the
  // live selection, because a tap does not re-render the screen.
  function syncIsolateControl() {
    const isolate = el['graph-isolate'];
    if (!isolate) return;
    const live = S.graphSelectedId ?? S.selectedId ?? null;
    const state = isolateControlState(live, S.graphIsolated ?? null);
    isolate.hidden = state.hidden;
    isolate.setAttribute('aria-pressed', String(state.pressed));
    isolate.textContent = state.label;
    isolate.onclick = () => {
      const seed = S.graphIsolated ?? S.graphSelectedId ?? S.selectedId ?? null;
      if (!seed) return;
      if (S.graphIsolated) ctx.showWholeGraph();
      else ctx.isolateGraph(seed);
    };
  }
  ctx.syncIsolateControl = syncIsolateControl;
  syncIsolateControl();
  renderGraph(el['graph-canvas'], {
    graph,
    selectedId: graphSelected,
    onOpen: (node) => ctx.openGraphNode(node),
    onSelect: (id) => { S.graphSelectedId = id; syncIsolateControl(); },
  });
  // One copy of a row: while a page is open its lines live in the page
  // view, so the Outliner holds nothing and cannot disagree with it.
  if (S.focusedPageId) {
    el['home-outline'].replaceChildren();
    el['home-outline'].dataset.signature = '';
    el['outliner-tree'].replaceChildren();
    el['outliner-tree'].dataset.signature = '';
  } else renderHomeOutline(el['home-outline'], outlineRows, {
      selectedId: S.outlineSelectedId,
      focusedId: S.focusedPageId,
      actionState: S.outlineSelectedId
        ? buildOutlineActionState(localPages, S.outlineSelectedId, session.listTags())
        : null,
      panel: S.outlinePanel,
      onSelect: (id) => {
        S.outlineSelectedId = S.outlineSelectedId === id ? null : id;
        S.graphSelectedId = S.outlineSelectedId;
        S.outlinePanel = null;
        render();
      },
      onOpen: (id) => {
        S.selectedId = id;
        S.focusedPageId = id;
        S.activeView = 'home';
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
  // One copy of the rows, moved to whichever host is on screen: the
  // side panel on a desktop, the Outliner screen on a phone.
  const treeHost = S.activeView === 'outliner' ? el['outliner-tree'] : el['outliner-slot'];
  if (el['home-outline'].parentElement !== treeHost) treeHost.append(el['home-outline']);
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
  // One writer per date: a tag's date field owns the page date, so the
  // page's own date control steps aside instead of disagreeing with it.
  el['page-date-group'].hidden = Boolean(editingPage && tagOwnsPageDate(editingPage, session.listTags()));
  el['home-outline'].hidden = Boolean(S.focusedPageId);
  el['home-h'].hidden = Boolean(S.focusedPageId);
  el['home-view'].dataset.fieldsOpen = String(Boolean(S.fieldsOpen && S.focusedPageId));
  el['page-meta'].hidden = !S.focusedPageId;
  el['page-children'].hidden = !S.focusedPageId;
  if (S.focusedPageId && editingPage) {
    renderPageView({ meta: el['page-meta'], body: el['page-body'], children: el['page-children'] }, {
      page: editingPage,
      row: outlineRows[0],
      rows: outlineRows.slice(1),
      onOpen: (id) => {
        S.selectedId = id;
        S.focusedPageId = id;
        S.pageEditing = false;
        render();
      },
    });
  } else {
    el['page-body'].hidden = true;
    el['page-children'].replaceChildren();
    el['page-children'].dataset.signature = '';
  }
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
  ctx.renderFieldsDrawer();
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
