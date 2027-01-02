// PIXIE ui/app/settings-events: Settings input/change event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { normalizeSettings } from '../../features/settings/settings-model.mjs';




// ctx-contract: requires=checkSyncMaxAge,clearRetryTimers,el,persist,persistSoon,render,renderSettings,runAutomation,scheduleAutomationTimer,startSyncMaxAgeTimer,state install-requires=el,state provides=-
export function installSettingsEvents(ctx) {
  const { el } = ctx;
  const S = ctx.state;
// The device name is read-only once set; the pencil is the only way in,
// and leaving the field closes it again.
el['device-name-edit'].addEventListener('click', () => {
  S.deviceNameEditing = true;
  ctx.renderSettings();
  el['device-name'].focus();
});
el['device-name'].addEventListener('blur', () => {
  if (!S.deviceNameEditing) return;
  S.deviceNameEditing = false;
  ctx.renderSettings();
});
el['device-name'].addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  el['device-name'].blur();
});
el['device-name'].addEventListener('input', () => {
  S.settings = normalizeSettings({ ...S.settings, deviceName: el['device-name'].value });
  ctx.persistSoon();
  ctx.renderSettings();
});
el['auto-sync'].addEventListener('change', () => {
  S.settings = normalizeSettings({ ...S.settings, autoSync: el['auto-sync'].checked });
  if (!S.settings.autoSync) {
    clearTimeout(S.syncTimer);
    ctx.clearRetryTimers();
    if (S.syncActivity?.kind === 'retrying') S.syncActivity = { kind: 'failed' };
  }
  ctx.persist();
  ctx.render();
});
el['sync-debounce'].addEventListener('change', () => {
  S.settings = normalizeSettings({
    ...S.settings,
    syncDebounceSeconds: Number(el['sync-debounce'].value),
    syncDebounceExplicit: true,
  });
  ctx.persist();
  ctx.render();
});
// The interval is kept as he typed it: a whole number of seconds or of
// minutes, and 0 means the device never syncs on its own for this reason.
function saveSyncMaxAge() {
  S.settings = normalizeSettings({
    ...S.settings,
    syncMaxAgeValue: Number(el['sync-max-age-value'].value),
    syncMaxAgeUnit: el['sync-max-age-unit'].value,
  });
  ctx.persist();
  ctx.render();
  ctx.startSyncMaxAgeTimer();
  ctx.checkSyncMaxAge();
}
el['sync-max-age-value'].addEventListener('change', saveSyncMaxAge);
el['sync-max-age-unit'].addEventListener('change', saveSyncMaxAge);
el['mirror-after-sync'].addEventListener('change', () => {
  S.settings = normalizeSettings({ ...S.settings, mirrorAfterSync: el['mirror-after-sync'].checked });
  ctx.persist();
  ctx.render();
});
el['weekly-snapshot'].addEventListener('change', () => {
  S.settings = normalizeSettings({ ...S.settings, weeklySnapshot: el['weekly-snapshot'].checked });
  ctx.persist();
  ctx.render();
  ctx.scheduleAutomationTimer();
});
el['cleanup-after-snapshot'].addEventListener('change', () => {
  S.settings = normalizeSettings({
    ...S.settings, cleanupAfterSnapshot: el['cleanup-after-snapshot'].checked,
  });
  ctx.persist();
  ctx.render();
});
el['snapshot-retention'].addEventListener('change', () => {
  S.settings = normalizeSettings({
    ...S.settings, snapshotRetention: el['snapshot-retention'].checked,
  });
  ctx.persist();
  ctx.render();
});
el['automation-run'].addEventListener('click', () => {
  void ctx.runAutomation({ force: true, trigger: 'manual' });
});

  Object.assign(ctx, {  });
}
