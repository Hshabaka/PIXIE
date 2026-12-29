// PIXIE ui/app/device-id: the id this browser uses for its presence card.
// Storage can be blocked, full, or unreadable — even reaching
// window.localStorage can throw — and the app must still start, so a failed
// read or write falls back to an id that lives for the page.
export const DEVICE_KEY = 'pixie.device.v1';

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function stableDeviceId(storage) {
  const store = resolveStorage(storage);
  try {
    const saved = JSON.parse(store?.getItem(DEVICE_KEY) ?? 'null');
    if (/^device-[A-Za-z0-9-]+$/.test(saved?.id ?? '')) return saved.id;
  } catch { /* unreadable or blocked: keep going in memory */ }
  const id = `device-${globalThis.crypto.randomUUID()}`;
  try { store?.setItem(DEVICE_KEY, JSON.stringify({ id })); } catch { /* memory only */ }
  return id;
}
