// PIXIE ui/app/settings-render: how Settings looks: tabs, derived status
// pills and switch labels, device rows, control state, and Deleted list
// rendering. It never runs an operation.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { deletedPageRows } from '../../features/pages/deleted-pages-model.mjs';
import { automationDue, normalizeSettingsSection, settingsSections } from '../../features/settings/settings-model.mjs';
import { createIcon } from '../icons.mjs';
import { renderDeletedPages } from '../settings/deleted-pages.mjs';


// ctx-contract: requires=accountBinding,deviceId,dropboxAuth,el,finalDeletePage,isSignedIn,persistSoon,refreshDevices,refreshTags,renderTheme,renderViewChrome,restoreDeletedPage,session,setText,setValue,settingsAction,state install-requires=accountBinding,dropboxAuth,el,isSignedIn,session,state provides=maybeRefreshDevices,maybeRefreshTags,renderSettings
export function installSettingsRender(ctx) {
  const { el, session, dropboxAuth, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
function automationStatusText() {
  if (S.automationLiveStatus) return S.automationLiveStatus;
  const { due, dueAt, nextAt } = automationDue({
    handledFor: S.automationState.handledFor,
    handledRecordedAt: S.automationState.handledRecordedAt,
  });
  const schedule = S.settings.weeklySnapshot
    ? due
      ? `Due since ${new Date(dueAt).toLocaleString()}; runs on open, online, and after sync.`
      : `Next run: ${new Date(nextAt).toLocaleString()}.`
    : 'Weekly snapshot is off.';
  const last = S.automationState.lastStatus
    ? ` Last run${S.automationState.lastRunAt ? ` ${new Date(S.automationState.lastRunAt).toLocaleString()}` : ''}: ${S.automationState.lastStatus}`
    : '';
  return `${schedule}${last}`;
}
// Tags are defined in the cloud, so opening the tab asks for the
// definitions this device has not seen yet; a tag created on another
// device arrives without a manual button. One refresh per visit: the
// visit flag is cleared when the tab is left, and the in-flight flag
// keeps a refresh's own renders from starting another.
function maybeRefreshTags() {
  if (S.activeSection !== 'tags') { S.tagRefreshVisit = false; return; }
  if (S.tagRefreshVisit || S.tagRefreshInFlight) return;
  if (!isSignedIn() || S.syncing) return;
  S.tagRefreshVisit = true;
  S.tagRefreshInFlight = true;
  void Promise.resolve(ctx.refreshTags())
    .catch(() => null)
    .finally(() => { S.tagRefreshInFlight = false; });
}
// The device block shows the last known list; opening it once fills that
// list instead of leaving the block empty until a manual press. One
// attempt per session, so a failing refresh cannot loop.
function maybeRefreshDevices() {
  if (S.activeSection !== 'advanced' || S.deviceRefreshRequested || S.cards.length) return;
  if (!isSignedIn() || S.syncing) return;
  S.deviceRefreshRequested = true;
  void ctx.settingsAction('Refresh devices', ctx.refreshDevices);
}
function renderSettings() {
  const status = session.status();
  const sections = settingsSections();
  S.activeSection = normalizeSettingsSection(S.activeSection);
  const tabsSignature = JSON.stringify([S.activeSection, sections]);
  if (tabsSignature !== S.settingsTabsSignature
    || el['settings-list'].childElementCount !== sections.length) {
    S.settingsTabsSignature = tabsSignature;
    el['settings-list'].replaceChildren(...sections.map((section) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'settings-tab';
    button.id = `settings-tab-${section.id}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(section.id === S.activeSection));
    button.setAttribute('aria-controls', `settings-panel-${section.id}`);
    button.tabIndex = section.id === S.activeSection ? 0 : -1;
    const heading = document.createElement('span');
    heading.className = 'settings-tab-heading';
    heading.append(createIcon(section.icon, { className: 'settings-tab-icon' }));
    const title = document.createElement('strong');
    title.textContent = section.title;
    heading.append(title);
    button.append(heading);
    button.addEventListener('click', () => {
      S.activeSection = section.id;
      ctx.persistSoon();
      ctx.renderViewChrome();
      ctx.maybeRefreshDevices();
      ctx.maybeRefreshTags();
    });
    button.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = sections.findIndex((item) => item.id === section.id);
      const next = event.key === 'Home' ? 0
        : event.key === 'End' ? sections.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + sections.length) % sections.length;
      S.activeSection = sections[next].id;
      ctx.persistSoon();
      ctx.renderViewChrome();
      document.querySelector(`#settings-tab-${S.activeSection}`)?.focus();
    });
      return button;
    }));
  }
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
  ctx.setText(el['automation-status'], automationStatusText());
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
  renderDeviceRows(ctx);
  ctx.renderTheme();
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

// One compact line per device in the Advanced block: name, this-device
// mark, and how long ago it synced, with the single action that flips
// that device beside it.
export function renderDeviceRows(ctx) {
  const { el, deviceId } = ctx;
  const S = ctx.state;
  el['device-rows'].replaceChildren(...S.cards.map((card) => {
    const row = document.createElement('div');
    row.className = 'settings-device-row';
    row.dataset.deviceId = card.deviceId;
    const text = document.createElement('div');
    text.className = 'settings-row-text';
    const name = document.createElement('p');
    name.className = 'settings-device-name';
    const strong = document.createElement('strong');
    const shownName = card.name && card.name !== card.deviceId ? card.name : 'Unnamed device';
    strong.textContent = shownName;
    name.append(strong);
    if (card.deviceId === deviceId) {
      const mark = document.createElement('span');
      mark.className = 'settings-this-device';
      mark.textContent = 'This device';
      name.append(mark);
    }
    const meta = document.createElement('p');
    meta.className = 'settings-device-meta';
    meta.textContent = `${card.active ? 'Active' : 'Deactivated'}`
      + ` · synced ${deviceSyncedLabel(card.lastSyncAt)}`;
    text.append(name, meta);
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'settings-device-action';
    action.dataset.deviceAction = card.active ? 'disconnect' : 'connect';
    action.dataset.deviceId = card.deviceId;
    action.textContent = card.active ? 'Disconnect' : 'Connect';
    action.setAttribute('aria-label',
      `${card.active ? 'Disconnect' : 'Connect'} ${shownName}`);
    const actions = document.createElement('div');
    actions.className = 'settings-device-actions';
    actions.append(action);
    // Delete hides on this device: removing the card of the device you are
    // holding would just re-register it on the next sync.
    if (!card.active && card.deviceId !== deviceId) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'settings-device-action delete';
      remove.dataset.deviceAction = 'delete';
      remove.dataset.deviceId = card.deviceId;
      remove.textContent = 'Delete';
      remove.setAttribute('aria-label', `Delete ${shownName} from the account`);
      actions.append(remove);
    }
    row.append(text, actions);
    return row;
  }));
}
// A device line reads like a person would say it, never an ISO stamp.
export function deviceSyncedLabel(iso) {
  const ms = Date.parse(iso ?? '');
  if (!Number.isFinite(ms)) return 'not yet';
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
