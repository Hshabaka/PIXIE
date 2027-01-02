// PIXIE core: sync engine over the provider contract.
// OneDrive is the single reference store. A returning device reads
// and reviews the current cloud state before any upload: its stale
// offline edit is preserved, then merged three-way or shown as a
// conflict. Writes are conditional on the revision last read, and
// a page removed after deletion cleanup is never resurrected by a
// stale device without an explicit final choice.
// Composition only: one mutable state S + shared ctx, installs
// core/sync/* responsibility modules in order.
import { installSyncState } from './sync/state.mjs';
import { installSyncPull } from './sync/pull.mjs';
import { installSyncPush } from './sync/push.mjs';
import { createSyncApi } from './sync/api.mjs';

// ctx-root: initial=deviceId,state,store provides=-
export function createSyncEngine({ store, deviceId }) {
  const ctx = {
    store, deviceId,
    state: {
      base: new Map(), local: new Map(), absent: new Set(),
      localVersions: new Map(), serialized: new WeakMap(),
    },
  };
  installSyncState(ctx);
  installSyncPull(ctx);
  installSyncPush(ctx);
  return createSyncApi(ctx);
}
