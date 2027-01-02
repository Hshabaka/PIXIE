// PIXIE ui/app/elements: every element id the app binds once, and the lookup that collects them.
// Extracted from app.mjs so the list of ids has one home and the
// composition root just calls collectElements().
export const ELEMENT_IDS = [
    'app-title', 'sync-now',
    'open-nav', 'nav-toggle', 'nav-toggle-slot', 'sidebar', 'sidebar-nav',
    'sidebar-scrim', 'list-title', 'list-count', 'folder-switch', 'work-head', 'hero-tile', 'hero-sub', 'home-input-mention', 'home-input-plus-slot',
    'hashtag-lines', 'bottom-bar',
    'settings-app-version', 'home-view', 'settings-popup',
    'close-settings', 'home-lines', 'home-input', 'home-new-line',
    'page-view', 'page-title', 'page-created', 'page-tags', 'page-body',
    'page-back', 'page-fields', 'page-done', 'page-children',
    'page-child-form', 'page-child-new', 'sync-status', 'search-input',
    'undo-bar', 'undo-text', 'undo-delete',
    'tag-picker', 'tag-icon-picker', 'tag-color-picker',
    'theme-accent-picker', 'theme-surface-picker', 'theme-font-picker',
    'theme-textsize-picker', 'theme-weight-picker', 'theme-spacing-picker',
    'theme-radius-picker', 'theme-density-picker', 'theme-shadow-picker',
    'theme-stroke-picker', 'theme-iconsize-picker',
    'theme-zoom-out', 'theme-zoom-in',
    'theme-zoom-range', 'theme-zoom-value', 'theme-reset', 'theme-status',
    'tag-name', 'tag-save', 'tag-delete', 'tag-unassign-delete',
    'tag-card-chip', 'tag-card-chip-name', 'tag-card-count', 'tag-task', 'tag-personal',
    'tag-fields', 'tag-field-add',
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
];

export function collectElements(doc = document) {
  return Object.fromEntries(ELEMENT_IDS.map((id) => [id, doc.querySelector(`#${id}`)]));
}
