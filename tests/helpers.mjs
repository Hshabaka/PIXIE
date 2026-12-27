// PIXIE tests/helpers: shared synthetic-test helpers.
// Memory storage, JSON responses, UI wiring text, lifecycle seeding,
// and a simulator-backed OneDrive store. One definition, reused by
// every split test file instead of copied per suite.
import { readFileSync, readdirSync } from 'node:fs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createGraphClient } from '../data/graph-client.mjs';
import { createOneDriveStore } from '../data/onedrive-store.mjs';

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}
export function jsonResponse(status, payload, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}
export function readUiApp() {
  const parts = [readFileSync(new URL('../ui/app.mjs', import.meta.url), 'utf8')];
  for (const name of readdirSync(new URL('../ui/app/', import.meta.url), { recursive: true })
    .filter((name) => name.endsWith('.mjs')).sort()) {
    parts.push(readFileSync(new URL(`../ui/app/${name}`, import.meta.url), 'utf8'));
  }
  return parts.join('\n').replaceAll('ctx.', '').replaceAll('S.', '');
}
const lifecycleBySession = new WeakMap();
export function lifecycleFor(session, store) {
  if (lifecycleBySession.has(session)) return lifecycleBySession.get(session);
  const lifecycle = createLifecycle({ store });
  lifecycleBySession.set(session, lifecycle);
  const state = session.exportState();
  if (state.ownCard) lifecycle.seedPresence?.(state.ownCard);
  lifecycle.seedPresenceCards?.(state.presenceCards);
  lifecycle.seedSnapshotState?.(state.snapshotState);
  lifecycle.seedOperations?.(state.operations);
  lifecycle.seedSequence?.(state.sequence);
  return lifecycle;
}
export function connectedStore(fake, storage = null) {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 'test-token' }, fetchFn: fake.fetchFn,
    sleep: async () => {},
  });
  return createOneDriveStore({ graph, fetchFn: fake.fetchFn, sleep: async () => {}, storage });
}

export const ledgerReasons = (result) => result.requests.ledger.map((entry) => entry.reason);
export const directUploads = (fake) => fake.calls.filter((call) => /upload\.sharepoint\.com|my\.microsoftpersonalcontent\.com/.test(call.url)).length;
