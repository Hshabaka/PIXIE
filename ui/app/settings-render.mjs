// PIXIE ui/app/settings-render: the Settings surface - control state, derived status text and the Deleted list - with the tab strip, the automation line and the lazy refreshes in their own modules.

import { deletedPageRows } from '../../features/pages/deleted-pages-model.mjs';
import { normalizeSettingsSection, settingsSections } from '../../features/settings/settings-model.mjs';
import { renderSettingsTabs } from './settings/tabs.mjs';
import { automationStatusText } from './settings/automation-status.mjs';
import { maybeRefreshDevices as maybeRefreshDevicesNow, maybeRefreshTags as maybeRefreshTagsNow } from './settings/lazy-refresh.mjs';
import { createIcon } from '../icons.mjs';
import { renderDeletedPages } from '../settings/deleted-pages.mjs';


export function installSettingsRender(ctx) {
  const { el, session, dropboxAuth, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
const maybeRefreshTags = () => maybeRefreshTagsNow({ ctx, S, signedIn: isSignedIn() });
const maybeRefreshDevices = () => maybeRefreshDevicesNow({ ctx, S, signedIn: isSignedIn() });
function renderSettings() {
  const status = session.status();
  const sections = settingsSections();
  S.activeSection = normalizeSettingsSection(S.activeSection);
  renderSettingsTabs({
    el, S, ctx, sections, createIcon,
    signature: JSON.stringify([S.activeSection, sections]),
  });
  ctx.renderViewChrome(status);
  // The device name is set once and then stays read-only behind the
  // pencil, so a stray tap cannot rename a registered device.
  el['device-name'].disabled = !S.deviceNameEditing && Boolean(S.settings.deviceName);
  el['device-name-edit'].disabled = S.deviceNameEditing;
  el['device-name-edit'].setAttribute('aria-label',
    S.deviceNameEditing ? 'Device name is being edited' : 'Edit device name');
  if (document.activeElement !== el['device-name']) ctx.setValue(el['device-name'], S.settings.deviceName);
  el['auto-sync'].checked = S.settings.autoSync;
  ctx.setValue(el['sync-debounce'], String(S.settings.syncDebounceSeconds));
  ctx.setValue(el['sync-max-age-value'], String(S.settings.syncMaxAgeValue));
  ctx.setValue(el['sync-max-age-unit'], S.settings.syncMaxAgeUnit);
  el['mirror-after-sync'].checked = S.settings.mirrorAfterSync;
  el['weekly-snapshot'].checked = S.settings.weeklySnapshot;
  el['cleanup-after-snapshot'].checked = S.settings.cleanupAfterSnapshot;
  el['snapshot-retention'].checked = S.settings.snapshotRetention;
  ctx.setText(el['automation-status'], automationStatusText({
    live: S.automationLiveStatus, state: S.automationState, settings: S.settings,
  }));
  const signedIn = isSignedIn();
  const microsoftQuarantined = Boolean(accountBinding.quarantineFor('microsoft'));
  const dropboxOn = dropboxAuth.isSignedIn();
  ctx.setText(el['dropbox-account-status'], !dropboxAuth.configured
    ? 'Dropbox mirror setup is not finished on this build.'
    : dropboxOn
      ? 'Connected · runs after OneDrive sync'
      : 'Ready to connect');
  // One button per account row: it reads Log in or Log out from the
  // live session and never needs a second control.
  ctx.setText(el['dropbox-connect'], dropboxOn ? 'Log out' : 'Log in');
  el['dropbox-connect'].setAttribute('aria-label',
    dropboxOn ? 'Log out of Dropbox' : 'Log in to Dropbox');
  el['dropbox-connect'].disabled = !dropboxAuth.configured;
  el['mirror-hint'].hidden = dropboxOn;
  el['mirror-after-sync'].disabled = !dropboxOn;
  for (const id of ['auto-sync', 'mirror-after-sync', 'weekly-snapshot',
    'cleanup-after-snapshot', 'snapshot-retention']) {
    const label = el[id].previousElementSibling;
    if (label) ctx.setText(label, el[id].checked ? 'On' : 'Off');
  }
  // Settings owns its controls' disabled state and Deleted list;
  // Home render only orchestrates the shared render pass.
  el['refresh-devices'].disabled = !signedIn || S.syncing || microsoftQuarantined;
  maybeRefreshDevices();
  maybeRefreshTags();
  // Device rows outlive a render, so their buttons take their state
  // here instead of at build time.
  // A press during a sync is queued with a visible message by the
  // action runner, so these stay live; only a missing session or a
  // quarantine takes them away.
  for (const button of el['device-rows'].querySelectorAll('[data-device-action]')) {
    button.disabled = !signedIn || microsoftQuarantined;
  }
  el.snapshot.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el.cleanup.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el['automation-run'].disabled = !signedIn || S.syncing || microsoftQuarantined || S.quarantineResolving;
  el['dropbox-mirror'].disabled = !dropboxOn || !signedIn || S.mirrorRunning
    || accountBinding.quarantines().length > 0 || S.quarantineResolving;
  renderDeletedPages(el['deleted-list'],
    deletedPageRows(session.listLocal(), session.absentIds()), {
      busy: S.syncing || S.quarantineResolving,
      signedIn: signedIn && !microsoftQuarantined,
      onRestore: ctx.restoreDeletedPage,
      onFinalDelete: ctx.finalDeletePage,
    });
}

  Object.assign(ctx, {
    maybeRefreshDevices, maybeRefreshTags, renderSettings,
  });
}
