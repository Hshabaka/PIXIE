// PIXIE ui/app/settings-render: Settings tabs/content and Tags panel rendering.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { deletedPageRows } from '../../features/pages/deleted-pages-model.mjs';

import { automationDue, settingsSections, weeklySnapshotSchedule } from '../../features/settings/settings-model.mjs';

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installSettingsRender(ctx) {
  const { el, session, dropboxAuth, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
function automationSummary() {
  if (!S.settings.weeklySnapshot) return 'Weekly snapshot off';
  const { nextAt } = weeklySnapshotSchedule();
  return `Friday 09:00 snapshot · next ${nextAt.toLocaleString()}`;
}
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
  const sections = settingsSections({
    microsoftSignedIn: isSignedIn(),
    deviceName: S.settings.deviceName || status.ownName,
    deviceActive: status.ownActive,
    appliedOp: status.appliedOp,
    dropboxConfigured: dropboxAuth.configured,
    dropboxSignedIn: dropboxAuth.isSignedIn(),
    autoSync: S.settings.autoSync,
    syncDebounceSeconds: S.settings.syncDebounceSeconds,
    weeklySnapshot: S.settings.weeklySnapshot,
    automationSummary: automationSummary(),
    deletedSummary: (() => {
      const count = deletedPageRows(session.listLocal(), session.absentIds()).length;
      return count ? `${count} deleted page(s) · restore or delete permanently` : 'No deleted pages';
    })(),
    lastSyncSummary: S.lastMetrics.split('\n')[0],
    tagSummary: (() => {
      const list = session.listTags();
      const held = session.tagHeldIssues().length;
      return list.length
        ? `${list.filter((tag) => !tag.deleted).length} active tag(s)${held ? ` · ${held} held assignment(s)` : ''} · refresh on demand`
        : 'No definitions loaded · refresh on demand only';
    })(),
  });
  if (!sections.some((section) => section.id === S.activeSection)) S.activeSection = 'account';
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
    const title = document.createElement('strong');
    title.textContent = section.title;
    const summary = document.createElement('span');
    summary.textContent = section.summary;
    button.append(title, summary);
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
    ? 'Microsoft signed in on this device. OneDrive app folder is the sync reference.'
    : 'Microsoft not signed in. Local test edits still save on this device.');
  if (document.activeElement !== el['device-name']) ctx.setValue(el['device-name'], S.settings.deviceName);
  el['auto-sync'].checked = S.settings.autoSync;
  ctx.setValue(el['sync-debounce'], String(S.settings.syncDebounceSeconds));
  el['mirror-after-sync'].checked = S.settings.mirrorAfterSync;
  el['weekly-snapshot'].checked = S.settings.weeklySnapshot;
  el['cleanup-after-snapshot'].checked = S.settings.cleanupAfterSnapshot;
  el['snapshot-retention'].checked = S.settings.snapshotRetention;
  ctx.setText(el['automation-status'], automationStatusText());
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
function renderTagsPanel() {
  const list = session.listTags();
  if (S.selectedTagId && !list.some((tag) => tag.id === S.selectedTagId)) {
    S.selectedTagId = list[0]?.id ?? null;
  }
  if (!S.selectedTagId && list.length) S.selectedTagId = list[0].id;
  const selectSignature = JSON.stringify(list.map((tag) =>
    [tag.id, tag.name, tag.icon, tag.deleted, tag.assignedCount]));
  if (selectSignature !== S.tagSelectSignature) {
    S.tagSelectSignature = selectSignature;
    el['tag-select'].replaceChildren(...list.map((tag) => {
      const option = document.createElement('option');
      option.value = tag.id;
      option.textContent = `${tag.deleted ? '[deleted] ' : ''}${tag.icon ? `${tag.icon} ` : ''}${tag.name} · assigned ${tag.assignedCount}`;
      return option;
    }));
  }
  ctx.setValue(el['tag-select'], S.selectedTagId ?? '');
  el['tag-select'].disabled = !list.length;
  const selected = list.find((tag) => tag.id === S.selectedTagId) ?? null;
  if (S.filledTagId !== S.selectedTagId) {
    S.filledTagId = S.selectedTagId;
    ctx.setValue(el['tag-name'], selected?.name ?? '');
    ctx.setValue(el['tag-icon'], selected?.icon ?? '');
    ctx.setValue(el['tag-color'], selected?.color ?? '');
  }
  const signedIn = isSignedIn() && !accountBinding.quarantineFor('microsoft');
  el['tag-refresh'].disabled = !signedIn || S.syncing;
  el['tag-create'].disabled = !signedIn || S.syncing;
  el['tag-save'].disabled = !signedIn || S.syncing || !selected;
  el['tag-delete'].disabled = !signedIn || S.syncing || !selected || selected.deleted;
  el['tag-unassign-delete'].hidden = S.blockedTagId !== S.selectedTagId;
  el['tag-unassign-delete'].disabled = !signedIn || S.syncing;
  const held = session.tagHeldIssues();
  const heldSignature = JSON.stringify(held);
  if (heldSignature !== S.tagHeldSignature) {
    S.tagHeldSignature = heldSignature;
    el['tag-held'].replaceChildren(...held.map((issue) => {
      const tag = session.tags.get(issue.tagId);
      const item = document.createElement('div');
      item.className = 'tag-held-item';
      const text = document.createElement('p');
      text.textContent = `Held: tag "${tag?.name ?? issue.tagId}" was deleted but is still assigned to ${issue.pageIds.length} page(s). The assignment is preserved. Choose one:`;
      const actions = document.createElement('div');
      actions.className = 'actions';
      for (const [action, label] of [
        ['restore', 'Restore tag'], ['unassign', 'Unassign from pages'],
      ]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.tagHeldAction = action;
        button.dataset.tagId = issue.tagId;
        button.textContent = label;
        actions.append(button);
      }
      item.append(text, actions);
      return item;
    }));
  }
  const conflict = session.tags.conflicts()[0] ?? null;
  el['tag-conflict'].hidden = !conflict;
  if (conflict) {
    el['tag-conflict-note'].textContent =
      `Tag conflict (${conflict.conflicts.map((item) => item.reason).join(', ')}): ` +
      `your edit "${conflict.local.name}" versus cloud "${conflict.remote.name}". ` +
      'Nothing was overwritten; choose the final definition.';
  }
  el['tag-conflict-mine'].disabled = !signedIn || S.syncing || !conflict;
  el['tag-conflict-cloud'].disabled = !signedIn || S.syncing || !conflict;
}

  Object.assign(ctx, { automationStatusText, automationSummary, dateInputValue, reminderInputValue, renderSettings, renderTagsPanel });
}
