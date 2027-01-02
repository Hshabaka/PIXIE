// PIXIE ui/app/settings-device-actions: Device list refresh and the
// per-device connect/disconnect action in the Advanced device block.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.

import { deviceLabel } from '../../features/pages/device-label.mjs';

// ctx-contract: requires=el,refreshDevices,session,settingsAction,state install-requires=el,session,state provides=setCardActive
export function installSettingsDeviceActions(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
el['refresh-devices'].addEventListener('click', () => {
  void ctx.settingsAction('Refresh devices', ctx.refreshDevices);
});
// Each row carries its own action, so managing a device never needs a
// selection step: the button you press names the device it flips.
async function setCardActive(card, active) {
  if (!globalThis.confirm(`${active ? 'Connect' : 'Disconnect'} ${card.name || 'this device'}?`)) return;
  const updated = await session.setDeviceActive(card.deviceId, active);
  await ctx.refreshDevices();
  el['devices-status'].textContent = `${updated.name} is now ${updated.active ? 'active' : 'deactivated'}.`;
}
// Deleting is offered only on a disconnected device, and it removes the
// card from the account, so the device leaves the list everywhere. A
// device that signs in again after that registers as a new card.
async function deleteCard(card) {
  const label = deviceLabel(card);
  if (!globalThis.confirm(
    `Delete ${label} from the account?\n\nIt is removed from the device list and from `
    + 'the cloud. If that device opens PIXIE again it registers as a new device.',
  )) return;
  await session.deleteDevice(card.deviceId);
  await ctx.refreshDevices();
  el['devices-status'].textContent = `${label} was deleted.`;
}
el['device-rows'].addEventListener('click', (event) => {
  const button = event.target.closest('[data-device-action]');
  if (!button) return;
  const card = S.cards.find((item) => item.deviceId === button.dataset.deviceId);
  if (!card) return;
  if (button.dataset.deviceAction === 'delete') {
    void ctx.settingsAction('Delete device', () => deleteCard(card));
    return;
  }
  void ctx.settingsAction(card.active ? 'Disconnect' : 'Connect',
    () => setCardActive(card, !card.active));
});
  Object.assign(ctx, { setCardActive });
}
