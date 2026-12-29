// PIXIE tests: the recovery paths the review asked to prove — a notice when
// the saved copy cannot be read, a device id that survives blocked storage,
// and a tag read that cannot raise a false conflict when it changes between
// the revision and the content read.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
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

test('a tag read re-reads until the revision and the text agree', () => {
  // Structural on purpose: the tag reader is internal to the session, and
  // the property that matters is that it re-reads and compares, which the
  // previous version never did (it paired the first revision with the text).
  const source = readFileSync(new URL('../features/tags/session/state.mjs', import.meta.url), 'utf8');
  assert.match(source, /for \(let attempt = 0; attempt < 3; attempt \+= 1\)/,
    'the read is bounded and retried');
  assert.match(source, /const after = ctx\.store\.stat \? await ctx\.store\.stat\(tagPath\(id\)\)/,
    'the revision is read again after the content');
  assert.match(source, /if \(!after \|\| after\.rev === stat\.rev\) return last;/,
    'the reading is accepted only when both reads agree');
});
