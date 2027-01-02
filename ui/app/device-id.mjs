// PIXIE ui/app/device-id: the id this browser uses for its presence card.
// Storage goes through the local-state feature adapter; a blocked,
// full, or unreadable store falls back to an id that lives for the page.
import { browserStorage } from '../../features/local-state/local-state.mjs';

export const DEVICE_KEY = 'pixie.device.v1';

export function stableDeviceId(storage) {
  const store = browserStorage('local', storage);
  try {
    const saved = JSON.parse(store.get(DEVICE_KEY) ?? 'null');
    if (/^device-[A-Za-z0-9-]+$/.test(saved?.id ?? '')) return saved.id;
  } catch { /* unreadable or blocked: keep going in memory */ }
  const id = `device-${globalThis.crypto.randomUUID()}`;
  store.set(DEVICE_KEY, JSON.stringify({ id }));
  return id;
}
