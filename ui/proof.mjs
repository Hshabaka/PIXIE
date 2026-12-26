// PIXIE ui: two-device proof surface (synthetic data only).
// Not the app UI. One shared synthetic page lets the owner prove
// the sync scenarios on two real devices against OneDrive:
// create/pull, offline edit in different places then merge,
// same-line conflict, and delete versus edit. The local draft and
// the exact base it started from persist on this device, so an
// offline edit survives closing the app. Nothing is overwritten
// silently: conflicts show both versions and keep the local draft.
import { createPage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';

const PAGE_ID = 'proof-page';
const STORAGE_KEY = 'pixie.proof.v1';
const DEFAULT_LINES = ['line one', 'line two', 'line three'];

export function initProof({ store, isSignedIn, describe }) {
  const el = {
    device: document.querySelector('#proof-device'),
    text: document.querySelector('#proof-text'),
    status: document.querySelector('#proof-status'),
    pull: document.querySelector('#proof-pull'),
    save: document.querySelector('#proof-save'),
    push: document.querySelector('#proof-push'),
    remove: document.querySelector('#proof-delete'),
    reset: document.querySelector('#proof-reset'),
    resolve: document.querySelector('#proof-resolve'),
  };
  if (!el.text) return { refresh() {} };

  const engine = createSyncEngine({ store, deviceId: 'proof' });
  let deleted = false;
  let conflictRev = null;

  function persist() {
    const draft = {
      device: el.device.value.trim(),
      text: el.text.value,
      deleted,
      state: engine.exportState(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  }
  function restore() {
    try {
      const draft = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      if (!draft) return false;
      el.device.value = draft.device ?? '';
      el.text.value = draft.text ?? '';
      deleted = draft.deleted === true;
      engine.importState(draft.state);
      return true;
    } catch { return false; }
  }
  const hadDraft = restore();
  if (!hadDraft) el.text.value = DEFAULT_LINES.join('\n');

  function currentPage() {
    return {
      ...createPage({ id: PAGE_ID, title: 'Synthetic proof page' }),
      lines: el.text.value.split('\n'),
      deleted,
    };
  }
  function show(page) {
    el.text.value = page.lines.join('\n');
    deleted = page.deleted === true;
  }
  function render(message) {
    const signedIn = isSignedIn();
    const baseRev = engine.baseRev(PAGE_ID);
    el.status.textContent =
      `${message}\nDevice: ${el.device.value.trim() || '(name this device)'}` +
      `\nBase revision: ${baseRev ?? 'none yet'} · Marked deleted: ${deleted ? 'yes' : 'no'}`;
    el.pull.disabled = !signedIn;
    el.push.disabled = !signedIn;
    el.save.disabled = false;
    el.remove.disabled = false;
    el.reset.disabled = false;
    el.resolve.disabled = !signedIn || !conflictRev;
  }
  async function run(label, action) {
    render(`${label}…`);
    try { render(await action()); }
    catch (error) { render(`${label} failed.\n${describe(error)}`); }
    persist();
  }

  el.pull.addEventListener('click', () => run('Pulling', async () => {
    await store.ensureLayout();
    const { pulled, held } = await engine.pull();
    const page = engine.getLocal(PAGE_ID);
    if (held.includes(PAGE_ID)) {
      return 'Remote changed while this device has an unsynced edit. ' +
        'Your local text was kept. Press Push to merge or see the conflict.';
    }
    if (page && pulled.includes(PAGE_ID)) {
      show(page);
      return `Pulled the proof page from OneDrive (${page.lines.length} lines).`;
    }
    if (page) return 'Already up to date with OneDrive.';
    return 'No proof page on OneDrive yet. Press Push to create it from this device.';
  }));

  el.save.addEventListener('click', () => {
    engine.setLocal(currentPage());
    persist();
    render('Saved on this device only (offline edit). It survives closing the app. Press Push when online.');
  });

  el.push.addEventListener('click', () => run('Pushing', async () => {
    await store.ensureLayout();
    const result = await engine.push(currentPage());
    if (result.status === 'synced') return `Synced to OneDrive. Revision: ${result.rev}`;
    if (result.status === 'merged') {
      show(result.page);
      return `Merged automatically: both edits are in the text above. Revision: ${result.rev}`;
    }
    conflictRev = result.remoteRev;
    return 'Conflict — nothing was overwritten. Your version stays in the box above.\n' +
      `Other device version:\n${result.remote.lines.join('\n')}\n` +
      `Marked deleted there: ${result.remote.deleted ? 'yes' : 'no'}. ` +
      'Edit the box to the final text you want, then press "Use box as final".';
  }));

  el.remove.addEventListener('click', () => {
    deleted = !deleted;
    engine.setLocal(currentPage());
    persist();
    render(deleted
      ? 'Marked deleted on this device only. Press Push to send the delete.'
      : 'Delete mark removed on this device only. Press Push to send the restore.');
  });

  el.reset.addEventListener('click', () => {
    conflictRev = null;
    localStorage.removeItem(STORAGE_KEY);
    engine.importState(null);
    deleted = false;
    el.text.value = DEFAULT_LINES.join('\n');
    render('Local proof state cleared on this device. OneDrive was not touched. Press Pull to start clean.');
  });

  el.resolve.addEventListener('click', () => run('Saving final version', async () => {
    const result = await engine.resolveWith(currentPage(), conflictRev);
    conflictRev = null;
    return `Final version synced by your explicit choice. Revision: ${result.rev}`;
  }));

  el.device.addEventListener('input', persist);
  el.text.addEventListener('input', persist);
  render(hadDraft
    ? 'Local proof draft restored on this device. Pull or Push when ready.'
    : 'Two-device proof ready. Name this device, then Pull first.');
  return { refresh: () => render(el.status.textContent.split('\n')[0]) };
}
