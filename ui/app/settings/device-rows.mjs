// PIXIE ui/app/settings/device-rows: the device list in Settings: one row per registered device, with its state, its sync time and its actions.
// Extracted from settings-actions.mjs. It takes the container, the cards
// and this device's id explicitly, so the rows are built from what is
// passed in and nothing is read off a module-level closure.
export function syncedLabel(iso) {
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

export function renderDeviceRowList({ container, cards, deviceId }) {
  container.replaceChildren(...cards.map((card) => {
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
      + ` · synced ${syncedLabel(card.lastSyncAt)}`;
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
