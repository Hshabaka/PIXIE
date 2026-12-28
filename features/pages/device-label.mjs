// PIXIE features/pages/device-label: the one way PIXIE names a device in text.
// A presence card may carry no name, or the device id as its name (older
// cards did). Either way the reader sees a name, never a raw id.
export function deviceLabel(device) {
  const name = typeof device === 'string' ? device : device?.name;
  const id = typeof device === 'string' ? device : device?.deviceId;
  return name && name !== id ? name : 'Unnamed device';
}
