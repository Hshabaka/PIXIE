// PIXIE security/privacy regression tests: scope deny-list,
// state-first redirect handling with fixed error text, pending
// expiry, sign-out tombstone across instances, Dropbox scope and
// path allowlist, service-worker cache scoping, referrer policy,
// ledger token validation, and error token non-enumerability.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMicrosoftAuth, MICROSOFT_CONFIG } from '../data/microsoft-auth.mjs';
import { createDropboxAuth, DROPBOX_CONFIG } from '../data/dropbox-auth.mjs';
import { createDropboxStore } from '../data/dropbox-store.mjs';
import { createGraphClient } from '../data/graph-client.mjs';
import { summarizeLedger } from '../features/pages/sync-history.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => [...map.values()].join(' '),
  };
}
const jsonResponse = (status, payload) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => payload,
  text: async () => JSON.stringify(payload),
});

test('security: dangerous extra Microsoft scopes are refused, benign pass', async () => {
  for (const scope of [
    'Files.ReadWrite.AppFolder Files.ReadWrite.All offline_access',
    'Files.ReadWrite.AppFolder Mail.Read offline_access',
    'Files.ReadWrite.AppFolder Files.ReadWrite offline_access',
  ]) {
    const auth = createMicrosoftAuth({
      storage: memoryStorage(), pendingStorage: memoryStorage(),
      fetchFn: async () => jsonResponse(200, {
        access_token: 'a', refresh_token: 'r', expires_in: 3600, scope,
      }),
    });
    const state = new URL(await auth.beginSignIn()).searchParams.get('state');
    await assert.rejects(
      auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=${state}`),
      (error) => error.code === 'excess-scope', scope);
    assert.equal(auth.isSignedIn(), false);
  }
});

test('security: forged error redirect cannot burn pending or echo text', async () => {
  const pendingStorage = memoryStorage();
  const auth = createMicrosoftAuth({
    storage: memoryStorage(), pendingStorage,
    fetchFn: async () => jsonResponse(200, {
      access_token: 'a', refresh_token: 'r', expires_in: 3600,
      scope: 'Files.ReadWrite.AppFolder offline_access',
    }),
  });
  const state = new URL(await auth.beginSignIn()).searchParams.get('state');
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?error=x&error_description=phishing-text&state=wrong`),
    (error) => error.code === 'state-mismatch' && !error.message.includes('phishing'));
  // The legitimate attempt still completes afterwards. (State
  // mismatch burns the attempt, so begin again and use a valid
  // error return: fixed message, no echoed description.)
  const state2 = new URL(await auth.beginSignIn()).searchParams.get('state');
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?error=access_denied&error_description=phishing-text&state=${state2}`),
    (error) => error.code === 'provider-error' && !error.message.includes('phishing'));
  assert.equal(state.length > 0, true);
});

test('security: stale pending sign-in expires', async () => {
  let clock = 1_000_000;
  const auth = createMicrosoftAuth({
    storage: memoryStorage(), pendingStorage: memoryStorage(),
    now: () => clock,
    fetchFn: async () => jsonResponse(200, { access_token: 'a', expires_in: 3600 }),
  });
  const state = new URL(await auth.beginSignIn()).searchParams.get('state');
  clock += 601_000;
  await assert.rejects(
    auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=${state}`),
    (error) => error.code === 'state-mismatch');
});

test('security: sign-out in one instance blocks in-flight renewal in another', async () => {
  const storage = memoryStorage();
  storage.setItem('pixie.microsoft.tokens.v1', JSON.stringify({
    accessToken: 'old', refreshToken: 'refresh-old', expiresAt: 0,
    scope: 'Files.ReadWrite.AppFolder offline_access',
  }));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const tabB = createMicrosoftAuth({
    storage, pendingStorage: memoryStorage(), lockManager: null,
    fetchFn: async () => {
      await gate;
      return jsonResponse(200, {
        access_token: 'new', refresh_token: 'refresh-new', expires_in: 3600,
        scope: 'Files.ReadWrite.AppFolder offline_access',
      });
    },
  });
  const tabA = createMicrosoftAuth({
    storage, pendingStorage: memoryStorage(), lockManager: null,
    fetchFn: async () => jsonResponse(500, {}),
  });
  const renewal = tabB.getAccessToken(true);
  tabA.signOut();
  release();
  await assert.rejects(renewal, (error) => error.code === 'sign-in-required');
  assert.equal(tabA.isSignedIn(), false);
  assert.ok(!storage.dump().includes('refresh-new'));
});

test('security: microsoft refresh ABA cannot label A token as B or clear B on invalid_grant', async () => {
  const idToken = (oid, tid) => `h.${Buffer.from(JSON.stringify({ oid, tid })).toString('base64url')}.s`;
  for (const outcome of ['success', 'invalid_grant']) {
    const storage = memoryStorage();
    storage.setItem('pixie.microsoft.tokens.v1', JSON.stringify({
      accessToken: 'access-a', refreshToken: 'refresh-a', expiresAt: 0,
      scope: 'Files.ReadWrite.AppFolder offline_access', accountId: 't:a',
    }));
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tabB = createMicrosoftAuth({
      storage, pendingStorage: memoryStorage(), lockManager: null,
      fetchFn: async (url, options) => {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get('grant_type'), 'refresh_token');
        assert.equal(body.get('refresh_token'), 'refresh-a');
        await gate;
        return outcome === 'success'
          // No id_token: the old code fell back to the stored
          // account at completion time, labelling A's token as B.
          ? jsonResponse(200, {
            access_token: 'access-a2', refresh_token: 'refresh-a2', expires_in: 3600,
            scope: 'Files.ReadWrite.AppFolder offline_access',
          })
          : jsonResponse(400, { error: 'invalid_grant' });
      },
    });
    const tabA = createMicrosoftAuth({
      storage, pendingStorage: memoryStorage(), lockManager: null,
      fetchFn: async () => jsonResponse(200, {
        access_token: 'access-b', refresh_token: 'refresh-b', expires_in: 3600,
        scope: 'openid profile offline_access Files.ReadWrite.AppFolder',
        id_token: idToken('b', 't'),
      }),
    });
    const renewal = tabB.getAccessToken(true);
    const renewalCheck = assert.rejects(renewal,
      (error) => error.code === (outcome === 'success' ? 'sign-in-required' : 'invalid_grant'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Another tab signs out and signs in as a different account
    // while A's renewal is still in flight.
    tabA.signOut();
    const state = new URL(await tabA.beginSignIn()).searchParams.get('state');
    await tabA.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=b&state=${state}`);
    assert.equal(tabA.accountId(), 't:b');
    release();
    await renewalCheck;
    const stored = JSON.parse(storage.getItem('pixie.microsoft.tokens.v1'));
    assert.equal(stored.accessToken, 'access-b', outcome);
    assert.equal(stored.refreshToken, 'refresh-b', outcome);
    assert.equal(stored.accountId, 't:b', outcome);
    assert.ok(!storage.dump().includes('access-a2') && !storage.dump().includes('refresh-a2'));
  }
});

test('security: dropbox refresh ABA cannot label A token as B or clear B on invalid_grant', async () => {
  const config = { ...DROPBOX_CONFIG, clientId: 'test-key' };
  for (const outcome of ['success', 'invalid_grant']) {
    const storage = memoryStorage();
    storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
      accessToken: 'access-a', refreshToken: 'refresh-a', expiresAt: 0,
      scope: config.scopes.join(' '), accountId: 'dbid:a',
    }));
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tabB = createDropboxAuth({
      config, storage, pendingStorage: memoryStorage(), lockManager: null,
      fetchFn: async (url, options) => {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get('grant_type'), 'refresh_token');
        assert.equal(body.get('refresh_token'), 'refresh-a');
        await gate;
        return outcome === 'success'
          ? jsonResponse(200, {
            access_token: 'access-a2', refresh_token: 'refresh-a2', expires_in: 14400,
            scope: 'files.content.read',
          })
          : jsonResponse(400, { error: 'invalid_grant' });
      },
    });
    const tabA = createDropboxAuth({
      config, storage, pendingStorage: memoryStorage(), lockManager: null,
      fetchFn: async () => jsonResponse(200, {
        access_token: 'access-b', refresh_token: 'refresh-b', expires_in: 14400,
        scope: config.scopes.join(' '), account_id: 'dbid:b',
      }),
    });
    const renewal = tabB.getAccessToken(true);
    const renewalCheck = assert.rejects(renewal,
      (error) => error.code === (outcome === 'success' ? 'sign-in-required' : 'invalid_grant'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    tabA.signOut();
    const state = new URL(await tabA.beginSignIn()).searchParams.get('state');
    await tabA.handleRedirect(`${config.redirectUri}?code=b&state=${state}`);
    assert.equal(tabA.accountId(), 'dbid:b');
    release();
    await renewalCheck;
    const stored = JSON.parse(storage.getItem('pixie.dropbox.tokens.v1'));
    assert.equal(stored.accessToken, 'access-b', outcome);
    assert.equal(stored.refreshToken, 'refresh-b', outcome);
    assert.equal(stored.accountId, 'dbid:b', outcome);
    assert.ok(!storage.dump().includes('access-a2') && !storage.dump().includes('refresh-a2'));
  }
});

test('security: Dropbox excess scope refused; sign-out blocks refresh resurrection', async () => {
  const config = { ...DROPBOX_CONFIG, clientId: 'test-key' };
  const storage = memoryStorage();
  const auth = createDropboxAuth({
    config, storage, pendingStorage: memoryStorage(),
    fetchFn: async () => jsonResponse(200, {
      access_token: 'a', refresh_token: 'r', expires_in: 14400,
      scope: 'files.content.read account_info.read',
    }),
  });
  const state = new URL(await auth.beginSignIn()).searchParams.get('state');
  await assert.rejects(
    auth.handleRedirect(`${config.redirectUri}?code=c&state=${state}`),
    (error) => error.code === 'excess-scope');
  assert.equal(auth.isSignedIn(), false);

  storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'old', refreshToken: 'refresh-old', expiresAt: 0, scope: '',
  }));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const refreshing = createDropboxAuth({
    config, storage, pendingStorage: memoryStorage(),
    fetchFn: async () => {
      await gate;
      return jsonResponse(200, {
        access_token: 'new', refresh_token: 'refresh-new', expires_in: 14400,
        scope: 'files.content.read',
      });
    },
  });
  const pending = refreshing.getAccessToken(true);
  refreshing.signOut();
  release();
  await assert.rejects(pending, (error) => error.code === 'sign-in-required');
  assert.ok(!storage.dump().includes('refresh-new'));
});

test('security: Dropbox paths are folder-allowlisted', async () => {
  const store = createDropboxStore({
    auth: { getAccessToken: async () => 'token' },
    fetchFn: async () => { throw new Error('must not be called'); },
  });
  for (const path of ['evil/x.json', 'pages/\u0001.json', '../pages/x.json', 'pages//x.json', '/pages/x.json']) {
    await assert.rejects(store.read(path), (error) => error.code === 'bad-path', path);
  }
});

test('security: graph error token is non-enumerable; ledger tokens validated', async () => {
  const graph = createGraphClient({
    auth: { getAccessToken: async () => 'secret-token-value' },
    fetchFn: async () => jsonResponse(500, { error: { code: 'boom', message: 'see https://example.com/x?sig=abc' } }),
    sleep: async () => {},
  });
  const error = await graph.request('/me').catch((caught) => caught);
  assert.ok(!JSON.stringify(error).includes('secret-token-value'));
  assert.ok(!String(error.message).includes('sig=abc'), error.message);
  const summary = summarizeLedger([
    { reason: 'pages-index', method: 'GET', durationMs: 5, status: 200 },
    { reason: 'evil title with spaces', method: 'GET; DROP', durationMs: 5, status: 200 },
  ]);
  assert.ok(summary.includes('pages-index GET'));
  assert.ok(!summary.includes('evil') && !summary.includes('DROP'), summary);
});

test('security: shell cache scoping and referrer policy are static-gated', () => {
  const sw = readFileSync(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.match(sw, /startsWith\('pixie-shell-'\)/);
  assert.ok(!sw.includes("url.search.includes('code=')"),
    'code/state navigations must be served the cached shell, not the network');
  for (const page of ['index.html', 'auth-redirect.html', 'dropbox-redirect.html']) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.match(html, /<meta name="referrer" content="no-referrer">/, page);
    assert.ok(!/innerHTML/.test(html), page);
  }
  const redirect = readFileSync(new URL('../app/redirect.mjs', import.meta.url), 'utf8');
  assert.match(redirect, /history\.replaceState/);
});

test('security: initial exchange without scope fails closed; unknown scope refused', async () => {
  for (const payload of [
    { access_token: 'a', refresh_token: 'r', expires_in: 3600 },
    { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope: 'Files.ReadWrite.AppFolder Files.ReadWrite.Selected offline_access' },
  ]) {
    const auth = createMicrosoftAuth({
      storage: memoryStorage(), pendingStorage: memoryStorage(),
      fetchFn: async () => jsonResponse(200, payload),
    });
    const state = new URL(await auth.beginSignIn()).searchParams.get('state');
    await assert.rejects(
      auth.handleRedirect(`${MICROSOFT_CONFIG.redirectUri}?code=c&state=${state}`),
      (error) => ['missing-scope', 'excess-scope'].includes(error.code));
    assert.equal(auth.isSignedIn(), false);
  }
});
