// PIXIE ui/app/device-id: the id this browser uses for its presence card.
// Storage can be blocked, full, or unreadable; the app must still start,
// so a failed read or write falls back to an id that lives for the page.
export const DEVICE_KEY = 'pixie.device.v1';

export function stableDeviceId(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(DEVICE_KEY) ?? 'null');
    if (/^device-[A-Za-z0-9-]+$/.test(saved?.id ?? '')) return saved.id;
  } catch { /* unreadable or blocked: keep going in memory */ }
  const id = `device-${globalThis.crypto.randomUUID()}`;
  try { storage.setItem(DEVICE_KEY, JSON.stringify({ id })); } catch { /* memory only */ }
  return id;
}
