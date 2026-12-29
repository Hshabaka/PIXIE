// PIXIE ui/app/settings-actions: shared Settings action runner: device rendering, queued explicit operations, guarded lifecycle actions.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.
import { renderDeviceRowList, syncedLabel } from './settings/device-rows.mjs';
import { runLifecycleAction, runSettingsAction } from './settings/actions.mjs';
import { normalizeSettings } from '../../features/settings/settings-model.mjs';

export function installSettingsActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
// One compact line per device in the Advanced block: name, this-device
// mark, and how long ago it synced, with the single action that flips
// that device beside it.
function renderDeviceRows() {
  renderDeviceRowList({ container: el['device-rows'], cards: S.cards, deviceId });
}
function renderDevices(result) {
  S.lastDevices = result;
  S.cards = result.cards;
  renderDeviceRows();
  // The rows are the whole picture; this live line only speaks when an
  // action has something to report, so a refresh leaves it quiet.
  el['devices-status'].textContent = '';
  if (!S.settings.deviceName && result.ownName && result.ownName !== deviceId) {
    S.settings = normalizeSettings({ ...S.settings, deviceName: result.ownName });
    ctx.persist();
  }
  ctx.render();
  return result;
}
async function refreshDevices() {
  return renderDevices(await session.refreshDevices());
}
function settingsAction(label, action) {
  return runSettingsAction(ctx, label, action);
}
function lifecycleAction(label, operation, action, describeResult, counts, options = {}) {
  return runLifecycleAction(ctx, label, operation, action, describeResult, counts, options);
}
  Object.assign(ctx, {
    lifecycleAction, refreshDevices, renderDevices, settingsAction, syncedLabel,
  });
}
