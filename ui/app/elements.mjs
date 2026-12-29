// PIXIE ui/app/elements: every element id the app binds once, and the lookup that collects them.
// Extracted from app.mjs so the list of ids has one home and the
// composition root just calls collectElements().
export const ELEMENT_IDS = [
    'app-title', 'app-bar', 'user-icon-slot', 'sync-now',
    'settings-app-version', 'open-settings', 'home-view', 'settings-view',
    'close-settings', 'home-lines', 'home-input', 'home-new-line',
    'tag-picker', 'tag-icon-picker', 'tag-color-picker', 'tag-preview',
    'tag-name', 'tag-save', 'tag-delete', 'tag-unassign-delete',
    'tags-status', 'tag-held', 'tag-conflict', 'tag-conflict-note',
    'tag-conflict-mine', 'tag-conflict-cloud',
    'conflict-panel', 'conflict-h', 'conflict-note', 'conflict-local', 'conflict-cloud',
    'conflict-mine', 'conflict-cloud-use', 'conflict-accept-delete',
    'settings-list', 'account-status', 'device-name', 'device-name-edit',
    'refresh-devices', 'device-rows', 'devices-status',
    'snapshot', 'cleanup', 'snapshot-status', 'mirror-after-sync', 'mirror-hint',
    'dropbox-connect',
    'dropbox-mirror', 'dropbox-status', 'dropbox-account-status',
    'auto-sync', 'sync-debounce', 'sync-max-age-value', 'sync-max-age-unit',
    'weekly-snapshot', 'cleanup-after-snapshot',
    'snapshot-retention', 'automation-run', 'automation-status',
    'deleted-list', 'deleted-status',
    'advanced-update', 'advanced-update-status', 'advanced-clear-data', 'advanced-clear-status',
    'diagnostics', 'sync-history', 'account-quarantine', 'account-quarantine-note',
    'account-continue-new', 'account-return-previous',
    'restore-notice', 'restore-notice-note', 'restore-notice-dismiss',
    // Graph view: the Home button that opens it, the canvas host, the edge
    // filters, the isolate control and the live region the canvas speaks to.
    'home-graph', 'graph-view', 'graph-canvas', 'graph-live',
    'graph-parent', 'graph-reference', 'graph-tag', 'graph-all', 'graph-isolate',
];

export function collectElements(doc = document) {
  return Object.fromEntries(ELEMENT_IDS.map((id) => [id, doc.querySelector(`#${id}`)]));
}
