// PIXIE tests: account binding quarantine. A different account
// must never inherit, upload, mirror, or erase the previous
// account's local state without an explicit choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountBinding } from '../features/account-binding.mjs';
import { createMicrosoftAuth, microsoftAccountIdFromIdToken } from '../data/microsoft-auth.mjs';
import { createDropboxAuth } from '../data/dropbox-auth.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const idToken = (oid, tid) => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${enc({ alg: 'none' })}.${enc({ oid, tid })}.sig`;
};

test('first identity binds, same identity ok, different quarantines without rebinding', () => {
  const binding = createAccountBinding({ storage: memoryStorage() });
  assert.equal(binding.observe('microsoft', 't:u1').status, 'bound');
  assert.equal(binding.observe('microsoft', 't:u1').status, 'ok');
  assert.equal(binding.observe('microsoft', 't:u2').status, 'quarantined');
  assert.equal(binding.boundId('microsoft'), 't:u1');
  assert.equal(binding.quarantine().seenId, 't:u2');
  // Previous account returning lifts quarantine by itself.
  assert.equal(binding.observe('microsoft', 't:u1').status, 'ok');
  assert.equal(binding.quarantine(), null);
});

test('explicit choices: continue rebinds, return keeps binding', () => {
  const binding = createAccountBinding({ storage: memoryStorage() });
  binding.observe('dropbox', 'dbid:1');
  binding.observe('dropbox', 'dbid:2');
  binding.returnToPreviousAccount('dropbox');
  assert.equal(binding.boundId('dropbox'), 'dbid:1');
  assert.equal(binding.quarantine(), null);
  binding.observe('dropbox', 'dbid:2');
  binding.continueWithNewAccount('dropbox', 'dbid:2');
  assert.equal(binding.boundId('dropbox'), 'dbid:2');
  assert.equal(binding.observe('dropbox', 'dbid:2').status, 'ok');
});

test('microsoft identity parses oid/tid and legacy session verifies by refresh', async () => {
  assert.equal(microsoftAccountIdFromIdToken(idToken('u1', 't1')), 't1:u1');
  assert.equal(microsoftAccountIdFromIdToken('junk'), null);
  const storage = memoryStorage();
  storage.setItem('pixie.microsoft.tokens.v1', JSON.stringify({
    accessToken: 'old', refreshToken: 'r1', expiresAt: Date.now() + 3600e3, scope: '',
  }));
  const auth = createMicrosoftAuth({
    storage, pendingStorage: memoryStorage(),
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        access_token: 'new', refresh_token: 'r2', expires_in: 3600,
        scope: 'openid profile offline_access Files.ReadWrite.AppFolder',
        id_token: idToken('u9', 't9'),
      }),
    }),
  });
  assert.equal(auth.accountId(), null);
  assert.equal(await auth.verifyAccountId(), 't9:u9');
  assert.equal(auth.accountId(), 't9:u9');
});

test('microsoft initial sign-in without identity fails closed', async () => {
  const storage = memoryStorage();
  const pending = memoryStorage();
  const auth = createMicrosoftAuth({
    storage, pendingStorage: pending,
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        access_token: 'a', refresh_token: 'r', expires_in: 3600,
        scope: 'openid profile offline_access Files.ReadWrite.AppFolder',
      }),
    }),
  });
  const url = new URL(await auth.beginSignIn());
  await assert.rejects(
    auth.handleRedirect(`https://hshabaka.github.io/PIXIE/auth-redirect.html?code=c&state=${url.searchParams.get('state')}`),
    (e) => e.code === 'missing-identity',
  );
  assert.equal(auth.isSignedIn(), false);
});

test('dropbox legacy session verifies account_id before mirror', async () => {
  const storage = memoryStorage();
  storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'tok', refreshToken: 'r', expiresAt: Date.now() + 3600e3, scope: '',
  }));
  const auth = createDropboxAuth({
    storage, pendingStorage: memoryStorage(),
    fetchFn: async (url) => {
      assert.match(String(url), /get_current_account/);
      return { ok: true, json: async () => ({ account_id: 'dbid:42' }) };
    },
  });
  assert.equal(await auth.verifyAccountId(), 'dbid:42');
  assert.equal(auth.accountId(), 'dbid:42');
});
