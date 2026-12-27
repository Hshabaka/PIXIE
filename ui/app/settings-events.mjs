// PIXIE ui/app/settings-events: Settings input/change event wiring.
// Installed by ui/app.mjs with the shared ctx (elements, session,
// injected deps) and S (the one mutable UI state object). UI imports
// Features and ui components only.

import { normalizeSettings } from '../../features/settings/settings-model.mjs';

import { ACCOUNT_BINDING_KEY } from '../../features/account/account-binding.mjs';


export function installSettingsEvents(ctx) {
  const { el, dropboxAuth } = ctx;
  const S = ctx.state;
el['device-name'].addEventListener('input', () => {
  S.settings = normalizeSettings({ ...S.settings, deviceName: el['device-name'].value });
  ctx.persist();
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

el['dropbox-status'].textContent = dropboxAuth.configured
  ? dropboxAuth.isSignedIn()
    ? 'Dropbox mirror connected. It runs in the background after OneDrive sync.'
    : 'Dropbox mirror is ready to connect.'
  : 'Dropbox mirror code is prepared, but setup is not finished: register a scoped App-folder Dropbox app, add redirect https://hshabaka.github.io/PIXIE/dropbox-redirect.html, enable files.metadata.read, files.metadata.write, files.content.read, and files.content.write, then provide the public app key. No app secret is needed.';
  Object.assign(ctx, {  });
}
