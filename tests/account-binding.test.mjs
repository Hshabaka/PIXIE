// PIXIE tests: account binding quarantine. A different account
// must never inherit, upload, mirror, or erase the previous
// account's local state without an explicit choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountBinding } from '../features/account/account-binding.mjs';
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

test('dropbox verifyAccountId cannot stamp a newer stored token', async () => {
  const storage = memoryStorage();
  storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'access-a', refreshToken: 'refresh-a',
    expiresAt: Date.now() + 3600e3, scope: '',
  }));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const auth = createDropboxAuth({
    storage, pendingStorage: memoryStorage(), lockManager: null,
    fetchFn: async (url, options) => {
      assert.match(String(url), /get_current_account/);
      assert.equal(options.headers.Authorization, 'Bearer access-a');
      await gate;
      return { ok: true, json: async () => ({ account_id: 'dbid:a' }) };
    },
  });
  const verifying = auth.verifyAccountId();
  const check = assert.rejects(verifying, (e) => e.code === 'sign-in-required');
  await new Promise((resolve) => setTimeout(resolve, 0));
  // A newer session lands while A's identity lookup is in flight;
  // A's account id must not be written onto B's token.
  storage.setItem('pixie.dropbox.tokens.v1', JSON.stringify({
    accessToken: 'access-b', refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600e3, scope: '', accountId: null,
  }));
  release();
  await check;
  const stored = JSON.parse(storage.getItem('pixie.dropbox.tokens.v1'));
  assert.equal(stored.accessToken, 'access-b');
  assert.equal(stored.accountId, null);
});

test('quarantine is per-provider: one never clears or hides the other', () => {
  const binding = createAccountBinding({ storage: memoryStorage() });
  binding.observe('microsoft', 't:u1');
  binding.observe('dropbox', 'dbid:1');
  assert.equal(binding.observe('microsoft', 't:u2').status, 'quarantined');
  assert.equal(binding.observe('dropbox', 'dbid:2').status, 'quarantined');
  assert.equal(binding.quarantines().length, 2);
  // Dropbox choice resolves only Dropbox.
  binding.returnToPreviousAccount('dropbox');
  assert.equal(binding.quarantineFor('dropbox'), null);
  assert.equal(binding.quarantineFor('microsoft').seenId, 't:u2');
  // Bound Microsoft account returning lifts only its own.
  assert.equal(binding.observe('microsoft', 't:u1').status, 'ok');
  assert.deepEqual(binding.quarantines(), []);
  // Legacy single-quarantine blob still loads.
  const legacyStorage = memoryStorage();
  legacyStorage.setItem('pixie.account-binding.v1', JSON.stringify({
    microsoft: 't:u1', dropbox: 'dbid:1',
    quarantine: { provider: 'dropbox', boundId: 'dbid:1', seenId: 'dbid:9', at: null },
  }));
  const legacy = createAccountBinding({ storage: legacyStorage });
  assert.equal(legacy.quarantineFor('dropbox').seenId, 'dbid:9');
  legacy.returnToPreviousAccount('dropbox');
  assert.equal(legacy.quarantine(), null, 'cleared legacy quarantine does not resurrect');
});

test('unknown identity and binding storage failure fail closed', async () => {
  const { createAccountGate } = await import('../features/account/account-binding.mjs');
  const binding = createAccountBinding({ storage: memoryStorage() });
  binding.observe('microsoft', 't:u1');
  assert.equal(binding.observe('microsoft', null).status, 'unknown');
  const unknownGate = createAccountGate({
    binding,
    authForProvider: () => ({ verifyAccountId: async () => null }),
  });
  await assert.rejects(unknownGate.ensureAccounts(['microsoft']),
    (e) => e.code === 'account-identity-unknown');
  const noAuthGate = createAccountGate({ binding, authForProvider: () => null });
  await assert.rejects(noAuthGate.ensureAccounts(['microsoft']),
    (e) => e.code === 'account-identity-unknown');

  const failingStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => {},
  };
  const broken = createAccountBinding({ storage: failingStorage });
  assert.equal(broken.observe('microsoft', 't:u1').status, 'storage-failed');
  assert.throws(() => broken.continueWithNewAccount('microsoft', 't:u2'),
    (e) => e.code === 'account-binding-storage-failed');
  assert.equal(broken.probeStorage(), false);

  // Write-only failure: first bind cannot be proven durable.
  const writeFailing = {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
    removeItem: () => {},
  };
  const unbound = createAccountBinding({ storage: writeFailing });
  assert.equal(unbound.observe('microsoft', 't:u1').status, 'storage-failed');
});

test('account gate is rechecked inside the operation lock', async () => {
  const { createAccountGate } = await import('../features/account/account-binding.mjs');
  const {
    createGuardedOperationRunner, createOperationLock,
  } = await import('../features/pages/operation-lock.mjs');
  const binding = createAccountBinding({ storage: memoryStorage() });
  let accountId = 't:u1';
  const gate = createAccountGate({
    binding,
    authForProvider: () => ({ verifyAccountId: async () => accountId }),
  });
  // Fake Web Locks: first holder blocks until released.
  let held = false;
  const waiters = [];
  const locks = {
    request: async (name, options, callback) => {
      if (held && options.ifAvailable) return callback(null);
      if (held) await new Promise((resolve) => waiters.push(resolve));
      held = true;
      try { return await callback({ name }); } finally {
        held = false;
        waiters.shift()?.();
      }
    },
  };
  const runner = createGuardedOperationRunner({
    operationLock: createOperationLock(locks),
    ensureAccounts: gate.ensureAccounts,
  });
  let release;
  const first = runner.run(() => new Promise((resolve) => { release = resolve; }));
  for (let i = 0; i < 20 && !release; i += 1) await Promise.resolve();
  let ran = false;
  const queued = runner.run(async () => { ran = true; return 'ran'; });
  // Account switches while the operation waits for the lock:
  // the gate inside the lock must see the new account.
  accountId = 't:u2';
  release('first');
  assert.equal((await first).value, 'first');
  await assert.rejects(queued, (e) => e.code === 'account-quarantined');
  assert.equal(ran, false, 'queued operation never ran under the wrong account');
  assert.equal(binding.quarantineFor('microsoft').seenId, 't:u2');

  // Background work coalesces behind same-tab foreground work
  // instead of queueing into a deadlock, and the gate still
  // applies when it does run.
  accountId = 't:u1'; // bound account returns, quarantine lifts
  let releaseForeground;
  const foreground = runner.run(
    () => new Promise((resolve) => { releaseForeground = resolve; }),
  );
  for (let i = 0; i < 20 && !releaseForeground; i += 1) await Promise.resolve();
  const background = await runner.runBackground(async () => 'background');
  assert.equal(background.status, 'coalesced');
  releaseForeground('done');
  await foreground;
  accountId = 't:u2';
  await assert.rejects(
    runner.runBackground(async () => 'background'),
    (e) => e.code === 'account-quarantined',
  );
});

test('microsoft display profile comes from the id_token claims', async () => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${enc({ alg: 'none' })}.${enc({
    oid: 'u7', tid: 't7', name: 'Ada Lovelace',
    preferred_username: 'ada@example.com',
  })}.sig`;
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
        token_type: 'Bearer',
        scope: 'openid profile offline_access Files.ReadWrite.AppFolder',
        id_token: token,
      }),
    }),
  });
  assert.equal(auth.accountProfile(), null, 'unknown identity stays neutral');
  await auth.verifyAccountId();
  assert.deepEqual(auth.accountProfile(),
    { name: 'Ada Lovelace', email: 'ada@example.com' });
});
