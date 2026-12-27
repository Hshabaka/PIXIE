// PIXIE ui/app/settings-render: Settings tabs, derived status pills/switch labels, control state, and Deleted list rendering.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { deletedPageRows } from '../../features/pages/deleted-pages-model.mjs';
import { automationDue, normalizeSettingsSection, settingsSections } from '../../features/settings/settings-model.mjs';
import { createIcon } from '../icons.mjs';
import { renderDeletedPages } from '../settings/deleted-pages.mjs';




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
      ? `Weekly snapshot due since ${new Date(dueAt).toLocaleString()}; it runs on open/online and after sync.`
      : `Next weekly snapshot: ${new Date(nextAt).toLocaleString()}.`
    : 'Weekly snapshot is off.';
  const last = S.automationState.lastStatus
    ? ` Last run${S.automationState.lastRunAt ? ` ${new Date(S.automationState.lastRunAt).toLocaleString()}` : ''}: ${S.automationState.lastStatus}`
    : '';
  return `${schedule}${last} Cleanup stays guarded by every active device plus snapshot coverage; retention keeps latest 4 weekly, then monthly for 6 months, never the snapshot covering an incomplete deletion.`;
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
    const summary = document.createElement('span');
    summary.className = 'settings-tab-summary';
    summary.textContent = section.summary;
    button.append(heading, summary);
    button.addEventListener('click', () => {
      S.activeSection = section.id;
      ctx.persistSoon();
      ctx.renderViewChrome();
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
  ctx.setText(el['account-status'], isSignedIn()
    ? 'Signed in · session renews automatically'
    : 'Not signed in · local edits save on this device');
  if (document.activeElement !== el['device-name']) ctx.setValue(el['device-name'], S.settings.deviceName);
  el['auto-sync'].checked = S.settings.autoSync;
  ctx.setValue(el['sync-debounce'], String(S.settings.syncDebounceSeconds));
  el['mirror-after-sync'].checked = S.settings.mirrorAfterSync;
  el['weekly-snapshot'].checked = S.settings.weeklySnapshot;
  el['cleanup-after-snapshot'].checked = S.settings.cleanupAfterSnapshot;
  el['snapshot-retention'].checked = S.settings.snapshotRetention;
  ctx.setText(el['automation-status'], automationStatusText());
  ctx.setText(el['dropbox-account-status'], !dropboxAuth.configured
    ? 'Dropbox mirror setup is not finished on this build.'
    : dropboxAuth.isSignedIn()
      ? 'Connected · runs after OneDrive sync'
      : 'Ready to connect');
  ctx.setText(el['sync-protection-status'],
    'Automatic: session renewal, conditional writes, three-way merge, visible conflicts, device acknowledgement, and deletion guards. '
    + (isSignedIn() ? 'Microsoft session is active on this device.' : 'Sign in to activate cloud sync.'));
  const signedIn = isSignedIn();
  const microsoftQuarantined = Boolean(accountBinding.quarantineFor('microsoft'));
  const setPill = (id, ok, text) => {
    ctx.setText(el[id], `● ${text}`);
    if (ok) el[id].dataset.tone = 'ok'; else delete el[id].dataset.tone;
  };
  setPill('account-pill', signedIn && !microsoftQuarantined,
    microsoftQuarantined ? 'Quarantined' : signedIn ? 'Connected' : 'Not signed in');
  setPill('onedrive-pill', signedIn && !microsoftQuarantined,
    microsoftQuarantined ? 'Paused' : signedIn ? 'Ready' : 'Sign in first');
  setPill('device-pill', status.presenceKnown && status.ownActive, !status.presenceKnown ? 'Checking' : status.ownActive ? 'Active' : 'Deactivated');
  setPill('dropbox-pill', dropboxAuth.isSignedIn(),
    !dropboxAuth.configured ? 'Not configured' : dropboxAuth.isSignedIn() ? 'Connected' : 'Ready');
  for (const id of ['auto-sync', 'mirror-after-sync', 'weekly-snapshot',
    'cleanup-after-snapshot', 'snapshot-retention']) {
    const label = el[id].previousElementSibling;
    if (label) ctx.setText(label, el[id].checked ? 'On' : 'Off');
  }
  // Settings owns its controls' disabled state and Deleted list;
  // Home render only orchestrates the shared render pass.
  el['refresh-devices'].disabled = !signedIn || S.syncing || microsoftQuarantined;
  el.snapshot.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el.cleanup.disabled = !signedIn || S.syncing || microsoftQuarantined;
  el['automation-run'].disabled = !signedIn || S.syncing || microsoftQuarantined || S.quarantineResolving;
  const selectedCard = S.cards.find((card) => card.deviceId === el['device-list'].value);
  el['device-list'].disabled = !signedIn || !S.cards.length;
  el.deactivate.disabled = !signedIn || !selectedCard?.active;
  el.reactivate.disabled = !signedIn || !selectedCard || selectedCard.active;
  el['dropbox-connect'].disabled = !dropboxAuth.configured || dropboxAuth.isSignedIn();
  el['dropbox-mirror'].disabled = !dropboxAuth.isSignedIn() || !signedIn || S.mirrorRunning
    || accountBinding.quarantines().length > 0 || S.quarantineResolving;
  el['dropbox-sign-out'].disabled = !dropboxAuth.isSignedIn();
  renderDeletedPages(el['deleted-list'],
    deletedPageRows(session.listLocal(), session.absentIds()), {
      busy: S.syncing || S.quarantineResolving,
      signedIn: signedIn && !microsoftQuarantined,
      onRestore: ctx.restoreDeletedPage,
      onFinalDelete: ctx.finalDeletePage,
    });
}

function dateInputValue(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10) : '';
}
function reminderInputValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
  Object.assign(ctx, { automationStatusText, dateInputValue, reminderInputValue, renderSettings });
}
