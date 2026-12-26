// PIXIE ui: two-device and lifecycle proof surface (synthetic only).
// Not the app UI. One shared synthetic page proves create/pull,
// offline merge, visible conflicts, returning-device review, device
// presence, numbered delete/restore operations, explicit snapshots,
// deactivation, and guarded cleanup against OneDrive. The local
// draft, exact sync base, stable device identity, applied operation,
// and any pending log operation persist on this device.
import { createPage, pagePath, parsePage } from '../core/page.mjs';
import { createSyncEngine } from '../core/sync-engine.mjs';
import { createLifecycle } from '../core/lifecycle.mjs';

const PAGE_ID = 'proof-page';
const STORAGE_KEY = 'pixie.proof.v1';
const DEVICE_KEY = 'pixie.device.v1';
const DEFAULT_LINES = ['line one', 'line two', 'line three'];

function stableDeviceId() {
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? 'null');
    if (/^device-[A-Za-z0-9-]+$/.test(saved?.id ?? '')) return saved.id;
  } catch { /* create a fresh identity below */ }
  const id = `device-${globalThis.crypto.randomUUID()}`;
  localStorage.setItem(DEVICE_KEY, JSON.stringify({ id }));
  return id;
}

export function initProof({ store, isSignedIn, describe }) {
  const el = {
    device: document.querySelector('#proof-device'),
    text: document.querySelector('#proof-text'),
    status: document.querySelector('#proof-status'),
    devices: document.querySelector('#proof-devices'),
    deviceList: document.querySelector('#proof-device-list'),
    pull: document.querySelector('#proof-pull'),
    save: document.querySelector('#proof-save'),
    push: document.querySelector('#proof-push'),
    remove: document.querySelector('#proof-delete'),
    reset: document.querySelector('#proof-reset'),
    resolve: document.querySelector('#proof-resolve'),
    refreshDevices: document.querySelector('#proof-refresh-devices'),
    snapshot: document.querySelector('#proof-snapshot'),
    cleanup: document.querySelector('#proof-cleanup'),
    deactivate: document.querySelector('#proof-deactivate'),
    reactivate: document.querySelector('#proof-reactivate'),
  };
  if (!el.text) return { refresh() {} };

  const deviceId = stableDeviceId();
  const engine = createSyncEngine({ store, deviceId });
  const lifecycle = createLifecycle({ store });
  let deleted = false;
  let conflictRev = null;
  let hasConflict = false;
  let appliedOp = 0;
  let pendingOp = null;
  let ownActive = true;
  let cards = [];

  function persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      device: el.device.value.trim(),
      deviceId,
      text: el.text.value,
      deleted,
      appliedOp,
      pendingOp,
      hasConflict,
      conflictRev,
      state: engine.exportState(),
    }));
  }

  function restore() {
    try {
      const draft = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      if (!draft) return false;
      el.device.value = draft.device ?? '';
      el.text.value = draft.text ?? '';
      deleted = draft.deleted === true;
      appliedOp = Number.isInteger(draft.appliedOp) ? draft.appliedOp : 0;
      pendingOp = draft.pendingOp?.pageId === PAGE_ID ? draft.pendingOp : null;
      hasConflict = draft.hasConflict === true;
      conflictRev = draft.conflictRev ?? null;
      engine.importState(draft.state);
      return true;
    } catch { return false; }
  }
  const hadDraft = restore();
  if (!hadDraft) el.text.value = DEFAULT_LINES.join('\n');

  function deviceName() {
    return el.device.value.trim() || 'Unnamed device';
  }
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
  function selectedCard() {
    return cards.find((card) => card.deviceId === el.deviceList?.value) ?? null;
  }

  function render(message) {
    const signedIn = isSignedIn();
    const baseRev = engine.baseRev(PAGE_ID);
    el.status.textContent =
      `${message}\nDevice: ${deviceName()} (${deviceId.slice(0, 15)}…) · ${ownActive ? 'active' : 'DEACTIVATED'}` +
      `\nApplied delete/restore operation: ${appliedOp}` +
      `\nBase revision: ${baseRev ?? (engine.isAbsent(PAGE_ID) ? 'permanently removed' : 'none yet')} · Marked deleted: ${deleted ? 'yes' : 'no'}`;
    el.pull.disabled = !signedIn;
    el.push.disabled = !signedIn;
    el.save.disabled = false;
    el.remove.disabled = false;
    el.reset.disabled = false;
    el.resolve.disabled = !signedIn || !hasConflict;
    for (const button of [el.refreshDevices, el.snapshot, el.cleanup]) {
      if (button) button.disabled = !signedIn;
    }
    if (el.deviceList) el.deviceList.disabled = !signedIn || !cards.length;
    if (el.deactivate) el.deactivate.disabled = !signedIn || !selectedCard() || !selectedCard().active;
    if (el.reactivate) el.reactivate.disabled = !signedIn || !selectedCard() || selectedCard().active;
  }

  async function run(label, action) {
    render(`${label}…`);
    try { render(await action()); }
    catch (error) { render(`${label} failed.\n${describe(error)}`); }
    persist();
  }

  async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false } = {}) {
    const card = acknowledgeWatermark
      ? await lifecycle.acknowledgeOperationWatermark({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      })
      : await lifecycle.upsertPresence({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      });
    ownActive = card.active;
    appliedOp = Math.max(appliedOp, card.appliedOp);
    return card;
  }

  async function refreshDeviceList() {
    const [nextCards, operations, snapshots] = await Promise.all([
      lifecycle.readPresenceCards(),
      lifecycle.readOperations(),
      lifecycle.readSnapshots(),
    ]);
    cards = nextCards;
    const own = cards.find((card) => card.deviceId === deviceId);
    if (own) ownActive = own.active;
    if (el.deviceList) {
      const previous = el.deviceList.value;
      el.deviceList.replaceChildren(...cards.map((card) => {
        const option = document.createElement('option');
        option.value = card.deviceId;
        option.textContent = `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''} — ${card.active ? 'active' : 'deactivated'} — applied op ${card.appliedOp}`;
        return option;
      }));
      el.deviceList.value = cards.some((card) => card.deviceId === previous) ? previous : deviceId;
    }
    if (el.devices) {
      const lines = cards.map((card) =>
        `${card.name}${card.deviceId === deviceId ? ' (this device)' : ''}: ${card.active ? 'active' : 'deactivated'}, applied op ${card.appliedOp}, last sync ${card.lastSyncAt ?? 'not recorded'}`);
      el.devices.textContent = [
        lines.length ? lines.join('\n') : 'No presence cards yet. Press Refresh devices.',
        `Delete/restore log: ${operations.length ? operations.map((op) => `#${op.seq} ${op.type}`).join(', ') : 'empty'}`,
        `Latest proof snapshot: ${snapshots.length ? `through operation ${snapshots.at(-1).snapshot.throughSeq}` : 'none'}`,
      ].join('\n');
    }
    return { cards, operations, snapshots };
  }

  async function cloudPage() {
    const entry = await store.read(pagePath(PAGE_ID));
    return entry ? { page: parsePage(entry.text), rev: entry.rev } : null;
  }

  function transitionType(remote, finalPage) {
    if (finalPage.deleted && remote && !remote.page.deleted) return 'delete';
    if (!finalPage.deleted && (remote?.page.deleted || (!remote && engine.basePage(PAGE_ID)))) return 'restore';
    if (finalPage.deleted && !remote && !engine.isAbsent(PAGE_ID) && !engine.basePage(PAGE_ID)) return 'delete';
    return null;
  }

  async function appendPendingIfCloudMatches() {
    if (!pendingOp) return null;
    const remote = await cloudPage();
    const matches = pendingOp.type === 'delete'
      ? !remote || remote.page.deleted
      : remote && !remote.page.deleted;
    if (!matches) return null;
    const op = await lifecycle.appendOperation({
      type: pendingOp.type, pageId: PAGE_ID, deviceId,
    });
    pendingOp = null;
    appliedOp = Math.max(appliedOp, op.seq);
    return op;
  }

  async function finishSuccessfulSync(remoteBefore, finalPage) {
    const type = transitionType(remoteBefore, finalPage);
    if (type) pendingOp = { type, pageId: PAGE_ID };
    let appended = null;
    let warning = '';
    try {
      appended = await appendPendingIfCloudMatches();
    } catch (error) {
      warning = `\nPage synced, but the ${pendingOp?.type ?? 'delete/restore'} log append failed and will retry on Refresh/Pull: ${describe(error)}`;
    }
    await syncPresence({
      lastSyncAt: new Date().toISOString(),
      acknowledgeWatermark: true,
    });
    await refreshDeviceList();
    return { appended, warning };
  }

  async function requireActiveForWrite(action) {
    const card = await syncPresence();
    if (!card.active) {
      throw new Error(`This device is deactivated, so ${action} is blocked. Review with Pull, then explicitly reactivate this device before uploading. Your local edit is preserved.`);
    }
  }

  el.pull.addEventListener('click', () => run('Pulling and reviewing cloud state', async () => {
    await store.ensureLayout();
    await syncPresence();
    const appended = await appendPendingIfCloudMatches().catch(() => null);
    const { pulled, held, absent } = await engine.pull();
    const page = engine.getLocal(PAGE_ID);
    await refreshDeviceList();
    if (held.includes(PAGE_ID)) {
      return 'Returning-device review: the cloud changed while this device has an unsynced edit. ' +
        'Your local text was preserved and nothing was uploaded. Press Push to merge or see the conflict.' +
        (absent.includes(PAGE_ID) ? '\nThe proof page was permanently removed from the cloud; Push will show that conflict instead of resurrecting it silently.' : '');
    }
    await syncPresence({
      lastSyncAt: new Date().toISOString(),
      acknowledgeWatermark: true,
    });
    await refreshDeviceList();
    if (page && pulled.includes(PAGE_ID)) {
      show(page);
      return absent.includes(PAGE_ID)
        ? 'Pulled the final deletion state: the proof page is permanently removed from OneDrive. This device now records that state.'
        : `Pulled the proof page from OneDrive (${page.lines.length} lines). Presence card updated at operation ${appliedOp}.` +
          (appended ? `\nRecorded pending ${appended.type} operation #${appended.seq}.` : '');
    }
    if (page) return `Already up to date with OneDrive. Presence card updated at operation ${appliedOp}.`;
    return 'No proof page on OneDrive yet. Press Push to create it from this device.';
  }));

  el.save.addEventListener('click', () => {
    engine.setLocal(currentPage());
    persist();
    render('Saved on this device only (offline edit). It survives closing the app. On return, Push reviews the cloud before uploading.');
  });

  el.push.addEventListener('click', () => run('Reviewing cloud, then pushing', async () => {
    engine.setLocal(currentPage());
    persist();
    await store.ensureLayout();
    await requireActiveForWrite('Push');
    const remoteBefore = await cloudPage();
    const result = await engine.push(currentPage());
    if (result.status === 'conflict') {
      hasConflict = true;
      conflictRev = result.remoteRev;
      await refreshDeviceList();
      if (!result.remote) {
        return 'Conflict — returning-device review found the proof page permanently removed from the cloud. ' +
          'Nothing was uploaded or resurrected. Your version stays in the box above.\n' +
          'Edit the box to the final text and press "Use box as final" only if you explicitly want to restore it, ' +
          'or mark it deleted and use the box as final to accept the deletion.';
      }
      return 'Conflict — cloud reviewed before upload; nothing was overwritten. Your version stays in the box above.\n' +
        `Other device version:\n${result.remote.lines.join('\n')}\n` +
        `Marked deleted there: ${result.remote.deleted ? 'yes' : 'no'}. ` +
        'Edit the box to the final text you want, then press "Use box as final".';
    }
    hasConflict = false;
    conflictRev = null;
    const finalPage = result.page ?? currentPage();
    if (result.page) show(result.page);
    const { appended, warning } = await finishSuccessfulSync(remoteBefore, finalPage);
    const opNote = appended ? `\nRecorded ${appended.type} operation #${appended.seq} in trash/.` : '';
    if (result.status === 'already-deleted') {
      return `Cloud review confirmed the proof page is already permanently removed. Nothing was uploaded. Presence card updated at operation ${appliedOp}.${opNote}${warning}`;
    }
    if (result.status === 'merged') {
      return `Returning-device review merged automatically: both edits are in the text above. Revision: ${result.rev}${opNote}${warning}`;
    }
    return `Synced to OneDrive after cloud review. Revision: ${result.rev}${opNote}${warning}`;
  }));

  el.remove.addEventListener('click', () => {
    deleted = !deleted;
    engine.setLocal(currentPage());
    persist();
    render(deleted
      ? 'Marked deleted on this device only. Press Push to review the cloud, send the delete, and record its numbered operation.'
      : 'Delete mark removed on this device only. Press Push to review the cloud, send the restore, and record its numbered operation.');
  });

  el.resolve.addEventListener('click', () => run('Saving final version', async () => {
    engine.setLocal(currentPage());
    persist();
    await store.ensureLayout();
    await requireActiveForWrite('final-version upload');
    const remoteBefore = await cloudPage();
    const result = await engine.resolveWith(currentPage(), conflictRev);
    if (result.status === 'conflict') {
      hasConflict = true;
      conflictRev = result.remoteRev;
      return result.remote
        ? 'The cloud changed again during resolution. Nothing was overwritten; review the newest version and choose again.'
        : 'The proof page was permanently removed during resolution. Nothing was resurrected; choose explicitly again.';
    }
    hasConflict = false;
    conflictRev = null;
    const { appended, warning } = await finishSuccessfulSync(remoteBefore, currentPage());
    const opNote = appended ? `\nRecorded ${appended.type} operation #${appended.seq} in trash/.` : '';
    return result.status === 'already-deleted'
      ? `Final choice accepted: the proof page stays permanently removed. Presence card updated at operation ${appliedOp}.${opNote}${warning}`
      : `Final version synced by your explicit choice. Revision: ${result.rev}${opNote}${warning}`;
  }));

  el.refreshDevices?.addEventListener('click', () => run('Refreshing devices', async () => {
    await store.ensureLayout();
    await syncPresence();
    const appended = await appendPendingIfCloudMatches().catch(() => null);
    if (appended) await syncPresence({ lastSyncAt: new Date().toISOString() });
    const { cards: listed, operations, snapshots } = await refreshDeviceList();
    return `Presence card for this device is in devices/. ${listed.length} device card(s), ` +
      `${operations.length} delete/restore operation(s), latest snapshot through operation ${snapshots.at(-1)?.snapshot.throughSeq ?? 'none'}.` +
      (appended ? `\nRecorded pending ${appended.type} operation #${appended.seq}.` : '') +
      (ownActive ? '' : '\nThis device is deactivated: Pull/review is allowed, uploads are blocked until explicit reactivation.');
  }));

  el.snapshot?.addEventListener('click', () => run('Creating proof snapshot', async () => {
    await store.ensureLayout();
    await requireActiveForWrite('snapshot creation');
    const remote = await cloudPage();
    const { operations, cards: listed } = await refreshDeviceList();
    const result = await lifecycle.createSnapshot({
      deviceId,
      page: remote?.page ?? null,
      operations,
      presenceCards: listed,
    });
    await syncPresence({ lastSyncAt: new Date().toISOString() });
    await refreshDeviceList();
    return `Synthetic proof snapshot created and read back: ${result.path}\nIt covers delete/restore operations through #${result.snapshot.throughSeq}. ` +
      'This is an explicit proof snapshot, not weekly automation yet.';
  }));

  el.cleanup?.addEventListener('click', () => run('Checking deletion-log cleanup', async () => {
    await store.ensureLayout();
    await requireActiveForWrite('cleanup');
    if (!globalThis.confirm('Clean up only delete/restore operations every active device applied, with a snapshot covering them?')) {
      return 'Cleanup cancelled. Nothing was removed.';
    }
    const result = await lifecycle.cleanup();
    if (result.removedPageIds.includes(PAGE_ID) && !engine.isDirty(PAGE_ID, currentPage())) {
      engine.markAbsent(currentPage());
      deleted = true;
    }
    await syncPresence({ lastSyncAt: new Date().toISOString() });
    await refreshDeviceList();
    if (result.status === 'nothing') return 'Deletion log is already empty. Nothing to clean.';
    if (result.status === 'blocked') {
      const reasons = [];
      if (result.blockers.noActiveDevices) reasons.push('no active device cards exist');
      for (const lagging of result.blockers.lagging) {
        reasons.push(`${lagging.name} applied operation ${lagging.appliedOp}, latest is ${lagging.latestSeq}`);
      }
      if (result.blockers.snapshotMissing) {
        reasons.push(`latest snapshot covers operation ${result.blockers.snapshotSeq}, latest operation is ${result.blockers.latestSeq}`);
      }
      return `Cleanup blocked safely. Nothing was removed.\n${reasons.join('\n')}`;
    }
    return `Cleanup ${result.status}: removed operation(s) ${result.cleanedSeqs.map((seq) => `#${seq}`).join(', ')}` +
      `${result.removedPageIds.length ? ` and deleted page marker(s): ${result.removedPageIds.join(', ')}` : ''}.` +
      `${result.remainingSeqs.length ? `\nStill waiting on operation(s): ${result.remainingSeqs.map((seq) => `#${seq}`).join(', ')}` : ''}`;
  }));

  async function setSelectedActive(active) {
    const card = selectedCard();
    if (!card) throw new Error('Select a device first.');
    const verb = active ? 'Reactivate' : 'Deactivate';
    if (!globalThis.confirm(`${verb} ${card.name}? ${active
      ? 'It will block cleanup again until it applies the latest operation.'
      : 'It will stop blocking cleanup, and its uploads will be blocked until explicit reactivation.'}`)) {
      return `${verb} cancelled. Nothing changed.`;
    }
    await store.ensureLayout();
    const updated = await lifecycle.setDeviceActive(card.deviceId, active);
    if (updated.deviceId === deviceId) ownActive = updated.active;
    await refreshDeviceList();
    return `${updated.name} is now ${updated.active ? 'active' : 'deactivated'}. Presence card updated in devices/.`;
  }
  el.deactivate?.addEventListener('click', () => run('Deactivating selected device', () => setSelectedActive(false)));
  el.reactivate?.addEventListener('click', () => run('Reactivating selected device', () => setSelectedActive(true)));
  el.deviceList?.addEventListener('change', () => render(el.status.textContent.split('\n')[0]));

  el.reset.addEventListener('click', () => {
    conflictRev = null;
    hasConflict = false;
    appliedOp = 0;
    pendingOp = null;
    localStorage.removeItem(STORAGE_KEY);
    engine.importState(null);
    deleted = false;
    el.text.value = DEFAULT_LINES.join('\n');
    render('Local proof draft cleared on this device. Stable device identity and its cloud presence card were kept; OneDrive data was not touched. Press Pull to review and start clean.');
  });

  el.device.addEventListener('input', persist);
  el.text.addEventListener('input', persist);
  render(hadDraft
    ? 'Local proof draft restored on this device. Pull to review the cloud, or Push to review before uploading.'
    : 'Two-device proof ready. Name this device, then Pull first.');
  return { refresh: () => render(el.status.textContent.split('\n')[0]) };
}
