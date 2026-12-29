// PIXIE ui/app/home-render: how Home looks: one line per page, one input row,
// the graph panel those pages draw when it is open, and the restore and
// account notices that sit above them. Installed by ui/app.mjs with the
// shared ctx and S. It never writes storage.
import { partitionVisiblePages } from '../../features/pages/page-library.mjs';
import { homeLines } from '../../features/pages/home-lines.mjs';
import { renderHomeLines } from '../home/home-lines.mjs';

import { REMOVED_FROM_CLOUD, summarizePageConflict } from '../../features/pages/conflict-summary.mjs';
import { buildGraph } from '../../features/graph/graph-edges.mjs';
import { isolateControlState } from '../../features/graph/graph-isolate-control.mjs';
import { renderGraph } from '../graph/graph-view.mjs';
import { restoreNoticeText, shouldShowRestoreNotice } from '../../features/local-state/restore-notice.mjs';


export function installHomeRender(ctx) {
  const { el, session, accountBinding } = ctx;
  const S = ctx.state;
  // The Graph button opens and closes the panel; the panel keeps its own
  // zoom and pan, so closing it never loses the picture, only hides it.
  el['home-graph']?.addEventListener('click', () => {
    const open = Boolean(el['graph-view'].hidden);
    el['graph-view'].hidden = !open;
    el['home-graph'].setAttribute('aria-pressed', String(open));
    render();
  });
  el['graph-isolate']?.addEventListener('click', () => {
    const seed = S.graphIsolated ?? S.graphSelectedId ?? S.selectedId ?? null;
    if (!seed) return;
    if (S.graphIsolated) ctx.showWholeGraph();
    else ctx.isolateGraph(seed);
  });
// The graph panel is Home's other way of reading the same pages: nodes are
// pages and tags, edges are the parent tree and the tags a page carries.
// It draws only while it is open, so a closed panel costs nothing.
function renderGraphPanel() {
  if (!el['graph-view'] || el['graph-view'].hidden) return;
  const graph = buildGraph(session.listLocal(), session.listTags(),
    { kinds: S.graphKinds ?? ['parent', 'tag'] });
  const isolate = el['graph-isolate'];
  if (isolate) {
    const seed = S.graphSelectedId ?? S.selectedId ?? null;
    const state = isolateControlState(seed, S.graphIsolated ?? null);
    isolate.hidden = state.hidden;
    isolate.setAttribute('aria-pressed', String(state.pressed));
    isolate.textContent = state.label;
  }
  renderGraph(el['graph-canvas'], {
    graph,
    selectedId: S.graphSelectedId ?? S.selectedId ?? null,
    onOpen: (node) => ctx.openGraphNode(node),
    onSelect: (id) => {
      S.graphSelectedId = id;
      renderGraphPanel();
    },
  });
}
function render() {
  // Focus preservation: rebuilding a control drops focus to <body>, so
  // remember it here and restore it once the replacement exists.
  const focusedId = document.activeElement?.id || null;
  const localPages = session.listLocal();
  const pages = partitionVisiblePages(localPages).all;
  if (S.selectedId && !pages.some((page) => page.id === S.selectedId)) S.selectedId = pages[0]?.id ?? null;
  if (!S.selectedId && pages.length) S.selectedId = pages[0].id;
  const page = ctx.selectedPage();
  if (S.editingLineId && !localPages.some(
    (candidate) => candidate.id === S.editingLineId && !candidate.deleted)) {
    S.editingLineId = null;
  }
  const tagById = new Map(session.listTags().map((tag) => [tag.id, tag]));
  const rows = homeLines(localPages).map((line) => {
    const tag = tagById.get((line.tags ?? [])[0]);
    return {
      ...line,
      tag: tag ? { name: tag.name, icon: tag.icon, color: tag.color } : null,
    };
  });
  renderHomeLines(el['home-lines'], rows, {
    editingId: S.editingLineId,
    onTag: ctx.toggleLineTag,
    tagPicker: ctx.lineTagPicker,
    tagPickerLineId: S.tagPickerLineId,
    onEdit: (id) => { S.editingLineId = id; render(); },
    onDelete: (id) => { S.editingLineId = null; ctx.deletePage(id); },
    onRename: (id, text) => {
      S.editingLineId = null;
      if (text === null) render(); else ctx.renameLine(id, text);
    },
  });
  const status = ctx.currentStatus();
  ctx.renderSyncState(status);
  el['sync-now'].disabled = !ctx.isSignedIn() || S.syncing
    || Boolean(accountBinding.quarantineFor('microsoft')) || S.quarantineResolving;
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
    queueMicrotask(() => el['home-new-line']?.focus());
  }
  S.conflictWasVisible = Boolean(conflict);
  if (conflict) {
    const relationConflict = ['parent-cycle', 'missing-parent', 'deleted-parent']
      .includes(conflict.reason);
    const tagConflict = conflict.reason === 'tag-deleted';
    el['conflict-note'].textContent = tagConflict
      ? 'This edit newly assigns a tag that was deleted. Nothing was uploaded and the assignment is preserved locally; restore the tag in Settings > Tags, then sync from Settings > Sync & backup.'
      : relationConflict
      ? 'This move would create a parent cycle or point to a missing/deleted parent. Nothing was uploaded. Restore the missing parent in Settings > Deleted pages, then sync from Settings > Sync & backup; or delete this line.'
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
        : REMOVED_FROM_CLOUD;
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
  renderAccountQuarantine();
  renderRestoreNotice();
  // Per-provider quarantine: a Dropbox quarantine pauses only
  // the mirror; a Microsoft quarantine pauses sync/automation
  // and the mirror. The gate inside the lock is the authority;
  // these disabled states only mirror it.
  const microsoftQuarantined = Boolean(accountBinding.quarantineFor('microsoft'));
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
  return ctx.selectedPage();
}
// A state blob that could not be read is replaced by a fresh copy; he is
// told once, on screen, instead of finding empty pages with no explanation.
function renderRestoreNotice() {
  if (!el['restore-notice']) return;
  el['restore-notice'].hidden = !shouldShowRestoreNotice({ restoreNotice: S.restoreNotice });
  el['restore-notice-dismiss'].disabled = !S.restoreNotice;
  if (S.restoreNotice && el['restore-notice-note']) {
    el['restore-notice-note'].textContent = restoreNoticeText(S.restoreBackupKept);
  }
}
el['restore-notice-dismiss']?.addEventListener('click', () => {
  S.restoreNotice = false;
  ctx.render();
});
function renderAccountQuarantine() {
  const quarantines = accountBinding.quarantines();
  if (!el['account-quarantine']) return;
  el['account-quarantine'].hidden = !quarantines.length;
  if (!quarantines.length) return;
  const notes = quarantines.map((quarantine) => quarantine.provider === 'dropbox'
    ? 'A different Dropbox account is connected. The backup mirror is paused. Continuing erases only the old mirror state on this device; returning disconnects this Dropbox account and keeps everything as it was.'
    : 'A different Microsoft account is signed in. Sync, automation, and the Dropbox mirror are paused, and nothing has been uploaded or erased. Continuing erases the old local PIXIE state on this device and loads the new account; returning signs this account out and keeps the old local state.');
  if (quarantines.length > 1) {
    notes.push('Resolve the Microsoft choice first; the Dropbox choice remains after it.');
  }
  el['account-quarantine-note'].textContent = notes.join(' ');
  el['account-continue-new'].disabled = S.quarantineResolving;
  el['account-return-previous'].disabled = S.quarantineResolving;
}

  Object.assign(ctx, { currentEditedPage, render });
}
