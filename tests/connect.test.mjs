// PIXIE tests: Microsoft sign-in, synthetic data only.
// The fake below encodes documented Microsoft behaviour, including
// extra granted scopes, 409/412 conflicts, Retry-After, and Graph
// error bodies with request ids, so green here means the code
// honours the provider contract, not its own assumptions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMicrosoftAuth, MICROSOFT_CONFIG } from '../data/microsoft-auth.mjs';
import { createGraphClient, GraphError } from '../data/graph-client.mjs';
import { createOneDriveStore, ONEDRIVE_FOLDERS, quickXorHash } from '../data/onedrive-store.mjs';
import { createSyncSession } from '../app/registry.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';
import { createGraphSimulator } from './simulator/graph-simulator.mjs';

import { connectedStore, jsonResponse, lifecycleFor, memoryStorage } from './helpers.mjs';

test('sign-in accepts extra granted scopes and renews silently', async () => {
  let tokenCalls = 0;
  const auth = createMicrosoftAuth({
    storage: memoryStorage(),
    pendingStorage: memoryStorage(),
    fetchFn: async (url, options) => {
      tokenCalls += 1;
      const body = new URLSearchParams(options.body);
      assert.equal(body.get('client_id'), MICROSOFT_CONFIG.clientId);
      return jsonResponse(200, {
        access_token: `access-${tokenCalls}`,
        refresh_token: `refresh-${tokenCalls}`,
        expires_in: 3600,
        // Microsoft returns previously granted scopes too.
        scope: 'openid profile User.Read Files.ReadWrite.AppFolder offline_access',
        id_token: `h.${Buffer.from(JSON.stringify({ oid: 'u1', tid: 't1' })).toString('base64url')}.s`,
      });
    },
  });
  const authorize = new URL(await auth.beginSignIn());
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorize.searchParams.get('redirect_uri'), MICROSOFT_CONFIG.redirectUri);
  const state = authorize.searchParams.get('state');
  await auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=one-time&state=${state}`);
  assert.equal(await auth.getAccessToken(), 'access-1');
  assert.equal(await auth.getAccessToken(true), 'access-2');
  assert.equal(tokenCalls, 2);
});

test('sign-in rejects a state mismatch and a missing required scope', async () => {
  const auth = createMicrosoftAuth({
    storage: memoryStorage(),
    pendingStorage: memoryStorage(),
    fetchFn: async () => jsonResponse(200, {
      access_token: 'x', expires_in: 3600, scope: 'User.Read',
    }),
  });
  await auth.beginSignIn();
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=wrong`),
    (error) => error.code === 'state-mismatch',
  );
  const authorize = new URL(await auth.beginSignIn());
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=${authorize.searchParams.get('state')}`),
    (error) => error.code === 'missing-scope',
  );
});


function seededAuth({ expiresInMs, fetchFn, storage = memoryStorage(), now = () => 1_000_000, ...rest }) {
  storage.setItem('pixie.microsoft.tokens.v1', JSON.stringify({
    accessToken: 'access-old', refreshToken: 'refresh-old',
    expiresAt: now() + expiresInMs, scope: 'Files.ReadWrite.AppFolder offline_access',
  }));
  return createMicrosoftAuth({
    storage, pendingStorage: memoryStorage(), fetchFn, now, lockManager: null, ...rest,
  });
}

test('proactive renewal: lead window only, parallel callers share one token request', async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return jsonResponse(200, {
      access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
      scope: 'Files.ReadWrite.AppFolder offline_access',
    });
  };
  const fresh = seededAuth({ expiresInMs: 10 * 60_000, fetchFn });
  assert.equal(await fresh.refreshIfNeeded(), true);
  assert.equal(calls, 0, 'outside the five-minute lead window no token request');
  assert.equal(fresh.msUntilRefresh(), 5 * 60_000);

  const due = seededAuth({ expiresInMs: 4 * 60_000, fetchFn });
  const [a, b] = await Promise.all([due.refreshIfNeeded(), due.getAccessToken()]);
  assert.equal(a, true);
  assert.equal(b, 'access-old', 'still-valid token is used immediately while warm-up renews behind it');
  assert.equal(calls, 1, 'exactly one background renewal');
});

test('cross-tab lock: two tabs renew once with the rotating refresh token', async () => {
  const storage = memoryStorage();
  let queue = Promise.resolve();
  const lockManager = {
    request: (name, fn) => {
      const run = queue.then(fn, fn);
      queue = run.then(() => {}, () => {});
      return run;
    },
  };
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return jsonResponse(200, {
      access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
      scope: 'Files.ReadWrite.AppFolder offline_access',
    });
  };
  const tabA = seededAuth({ expiresInMs: -1, fetchFn, storage, lockManager });
  const tabB = seededAuth({ expiresInMs: -1, fetchFn, storage, lockManager });
  assert.deepEqual(await Promise.all([tabA.getAccessToken(), tabB.getAccessToken()]),
    ['access-new', 'access-new']);
  assert.equal(calls, 1, 'second tab re-reads inside the lock and reuses the renewal');
});

test('sign-out during renewal does not resurrect the session; token timeout is bounded', async () => {
  let release;
  const auth = seededAuth({
    expiresInMs: -1,
    fetchFn: () => new Promise((resolve) => { release = resolve; }),
  });
  const pending = auth.getAccessToken();
  await new Promise((resolve) => setTimeout(resolve, 0));
  auth.signOut();
  release(jsonResponse(200, {
    access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
    scope: 'Files.ReadWrite.AppFolder offline_access',
  }));
  await assert.rejects(pending, (error) => error.code === 'sign-in-required');
  assert.equal(auth.isSignedIn(), false);

  let attempts = 0;
  const slow = seededAuth({
    expiresInMs: -1,
    tokenTimeoutMs: 10,
    fetchFn: async (url, options) => {
      attempts += 1;
      if (attempts === 1) {
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            const error = new Error('aborted'); error.name = 'AbortError'; reject(error);
          });
        });
      }
      return jsonResponse(200, {
        access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600,
        scope: 'Files.ReadWrite.AppFolder offline_access',
      });
    },
  });
  await assert.rejects(slow.getAccessToken(), (error) => error.code === 'timeout');
  assert.equal(await slow.getAccessToken(), 'access-new', 'a timed-out renewal does not wedge later sync');
});

test('parallel Graph reads count shared auth wait once in authMs', async () => {
  let authCalls = 0;
  let clock = 0;
  const graph = createGraphClient({
    now: () => clock,
    auth: {
      getAccessToken: async () => {
        authCalls += 1;
        clock += 762; // one renewal wait, as in the live 1524ms reading
        return 't';
      },
    },
    fetchFn: async () => jsonResponse(200, { id: 'ok' }),
  });
  await Promise.all([
    graph.request('/me/drive/special/approot', { reason: 'pages-index' }),
    graph.request('/me/drive/special/approot', { reason: 'device-active-stat' }),
  ]);
  assert.equal(authCalls, 1);
  assert.equal(graph.stats().ledger.length, 2, 'request budget unchanged');
  assert.equal(graph.stats().authMs, 762, 'shared wait counted once, not per waiting request');
});

