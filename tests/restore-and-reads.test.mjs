// PIXIE tests: the recovery paths the review asked to prove — a notice when
// the saved copy cannot be read, a device id that survives blocked storage,
// and a tag read that cannot raise a false conflict when it changes between
// the revision and the content read.
import { test } from 'node:test';
import { createTagSession } from '../features/tags/tag-session.mjs';
import assert from 'node:assert/strict';
import {
  RESTORE_NOTICE_NO_BACKUP, RESTORE_NOTICE_WITH_BACKUP,
  restoreNoticeText, shouldShowRestoreNotice,
} from '../features/local-state/restore-notice.mjs';
import { stableDeviceId } from '../ui/app/device-id.mjs';

test('the restore notice only promises a backup that was written', () => {
  assert.equal(restoreNoticeText(true), RESTORE_NOTICE_WITH_BACKUP);
  assert.equal(restoreNoticeText(false), RESTORE_NOTICE_NO_BACKUP);
  assert.match(RESTORE_NOTICE_WITH_BACKUP, /stays in this browser as a backup/);
  assert.doesNotMatch(RESTORE_NOTICE_NO_BACKUP, /stays in this browser as a backup/);
  assert.match(RESTORE_NOTICE_NO_BACKUP, /would not let PIXIE keep a backup/);
  assert.equal(shouldShowRestoreNotice({ restoreNotice: true }), true);
  assert.equal(shouldShowRestoreNotice({ restoreNotice: false }), false);
  assert.equal(shouldShowRestoreNotice({}), false);
});

test('a storage getter that throws still yields a device id', () => {
  // Reaching window.localStorage can itself throw (blocked cookies, a
  // sandboxed frame); the default path must not run outside a try.
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  try {
    const id = stableDeviceId();
    assert.match(id, /^device-[A-Za-z0-9-]+$/, 'the app still gets an id');
  } finally {
    if (real) Object.defineProperty(globalThis, 'localStorage', real);
    else delete globalThis.localStorage;
  }
});

test('blocked or full storage still yields a device id', () => {
  const blocked = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
  };
  const id = stableDeviceId(blocked);
  assert.match(id, /^device-[A-Za-z0-9-]+$/, 'an id is still produced');
  const kept = new Map();
  const working = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => { kept.set(key, value); },
  };
  const first = stableDeviceId(working);
  assert.equal(stableDeviceId(working), first, 'a readable storage keeps the id');
  assert.equal(JSON.parse(kept.get('pixie.device.v1')).id, first);
});

test('a tag that changes mid-read is re-read until text and revision agree', async () => {
  // The store moves under the reader: rev A, then B, then A again, with the
  // text always naming the revision it belongs to. The returned entry must
  // pair a text with its own revision, which is what stops the false
  // conflict; the previous version returned after the first read.
  const sequence = ['A', 'B', 'A', 'A'];
  let statCalls = 0;
  let current = 'A';
  const store = {
    stat() { current = sequence[Math.min(statCalls, sequence.length - 1)]; statCalls += 1; return { rev: current, id: 'item-1' }; },
    readContent() { return { text: JSON.stringify({ schema: 1, id: 'tag-a', name: `name-${current}`, icon: null, color: null }) }; },
    read() { return this.readContent(); },
  };
  const session = createTagSession({ store });
  const entry = await session.readRemote('tag-a');
  assert.ok(entry, 'a reading comes back');
  assert.equal(entry.tag.name, `name-${entry.rev}`,
    'the text belongs to the revision that came with it');
  assert.ok(statCalls > 2, `re-read after the change (stat calls: ${statCalls})`);
});

test('a tag that never settles stops after bounded tries without throwing', async () => {
  let n = 0;
  const store = {
    stat() { n += 1; return { rev: `rev-${n}`, id: 'item-1' }; },
    readContent() { return { text: JSON.stringify({ schema: 1, id: 'tag-a', name: 'moving', icon: null, color: null }) }; },
    read() { return this.readContent(); },
  };
  const session = createTagSession({ store });
  const entry = await session.readRemote('tag-a');
  assert.ok(entry, 'the newest reading is handed back');
  assert.ok(n <= 6, `bounded attempts, got ${n} stats`);
});
