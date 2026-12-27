// PIXIE ui/app/settings-device-actions: Device refresh, deactivate, and reactivate actions.
// Installed by ui/app.mjs with the shared ctx and S. UI imports
// Features and ui components only.

export function installSettingsDeviceActions(ctx) {
  const { el, session, deviceId, isSignedIn, describe } = ctx;
  const S = ctx.state;
el['refresh-devices'].addEventListener('click', () => {
  void ctx.settingsAction('Refresh devices', ctx.refreshDevices);
});
async function setSelectedActive(active) {
  const card = S.cards.find((item) => item.deviceId === el['device-list'].value);
  if (!card) throw new Error('Refresh devices and select one first.');
  const verb = active ? 'Reactivate' : 'Deactivate';
  if (!globalThis.confirm(`${verb} ${card.name}?`)) return;
  const updated = await session.setDeviceActive(card.deviceId, active);
  await ctx.refreshDevices();
  el['devices-status'].textContent = `${updated.name} is now ${updated.active ? 'active' : 'deactivated'}.`;
}
el.deactivate.addEventListener('click', () => { void ctx.settingsAction('Deactivate', () => setSelectedActive(false)); });
el.reactivate.addEventListener('click', () => { void ctx.settingsAction('Reactivate', () => setSelectedActive(true)); });
el['device-list'].addEventListener('change', ctx.render);
  Object.assign(ctx, { setSelectedActive });
}
