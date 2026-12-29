// PIXIE data/oauth/epoch: the persisted monotonic session epoch. It only
// ever moves forward, so a completion bound to an older epoch can never
// match a newer session; a boolean or timestamp tombstone would have an ABA
// hole when another tab signs out and back in during a renewal.
export function createSessionEpoch(storage, key) {
  const readEpoch = () => {
    try {
      const value = Number(storage?.getItem(key));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return 0; }
  };
  const bumpEpoch = () => {
    const next = readEpoch() + 1;
    try { storage?.setItem(key, String(next)); } catch { /* account binding still guards */ }
    return next;
  };
  return { readEpoch, bumpEpoch };
}
