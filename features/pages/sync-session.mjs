// PIXIE features/pages: daily multi-page sync session.
// Local-first over the proven sync engine and lifecycle. Normal
// sync is scoped: delta Pull of the known pages/ index, changed
// pages only, presence checked fresh before upload, delete/restore
// operations appended only for real transitions, and device-list or
// snapshot work kept off the page-edit critical path. Conflicts are
// returned explicitly; nothing is silently overwritten or revived.
import { createPage, pagePath, parsePage } from '../../core/page.mjs';
import { createSyncEngine } from '../../core/sync-engine.mjs';
import { createLifecycle } from '../../core/lifecycle.mjs';
import { PROOF_PAGE_ID } from './page-library.mjs';

export function createSyncSession({ store, deviceId, deviceName = () => 'Unnamed device' } = {}) {
  const engine = createSyncEngine({ store, deviceId });
  const lifecycle = createLifecycle({ store });
  let appliedOp = 0;
  let ownActive = true;
  let pendingOps = [];
  let conflicts = new Map();

  async function cloudPage(id) {
    const entry = await store.read(pagePath(id));
    return entry ? { page: parsePage(entry.text), rev: entry.rev } : null;
  }
  async function syncPresence({ lastSyncAt = null, acknowledgeWatermark = false, fresh = false } = {}) {
    const card = acknowledgeWatermark
      ? await lifecycle.acknowledgeOperationWatermark({
        deviceId, name: deviceName(), appliedOp, lastSyncAt,
      })
      : await lifecycle.upsertPresence({
        deviceId, name: deviceName(), appliedOp, lastSyncAt, fresh,
      });
    ownActive = card.active;
    appliedOp = Math.max(appliedOp, card.appliedOp);
    return card;
  }
  async function requireActive(action) {
    const card = await syncPresence({ fresh: true });
    if (!card.active) {
      throw new Error(`This device is deactivated, so ${action} is blocked. Review with Pull, then explicitly reactivate this device before uploading. Your local edits are preserved.`);
    }
  }
  function transitionType(remote, finalPage, hadBaseBefore) {
    if (finalPage.deleted && remote && !remote.page.deleted) return 'delete';
    if (!finalPage.deleted && (remote?.page.deleted || (!remote && hadBaseBefore))) return 'restore';
    if (finalPage.deleted && !remote && !engine.isAbsent(finalPage.id) && !hadBaseBefore) return 'delete';
    return null;
  }
  async function appendPending() {
    const appended = [];
    const remaining = [];
    for (const pending of pendingOps) {
      const remote = await cloudPage(pending.pageId);
      const matches = pending.type === 'delete'
        ? !remote || remote.page.deleted
        : remote && !remote.page.deleted;
      if (!matches) { remaining.push(pending); continue; }
      const op = await lifecycle.appendOperation({
        type: pending.type, pageId: pending.pageId, deviceId,
      });
      appliedOp = Math.max(appliedOp, op.seq);
      appended.push(op);
    }
    pendingOps = remaining;
    return appended;
  }
  async function finish(remoteBefore, finalPage, hadBaseBefore) {
    const type = transitionType(remoteBefore, finalPage, hadBaseBefore);
    if (type && !pendingOps.some((op) => op.pageId === finalPage.id && op.type === type)) {
      pendingOps.push({ type, pageId: finalPage.id });
    }
    let appended = [];
    let warning = '';
    try { appended = await appendPending(); } catch (error) {
      warning = `Page synced, but the delete/restore log append will retry: ${error.message}`;
    }
    await syncPresence({ lastSyncAt: new Date().toISOString(), acknowledgeWatermark: true });
    return { appended, warning };
  }

  async function pull() {
    const started = performance.now();
    await store.ensureLayout();
    await syncPresence();
    const appended = await appendPending().catch(() => []);
    const result = await engine.pull();
    if (!result.held.length) {
      await syncPresence({ lastSyncAt: new Date().toISOString(), acknowledgeWatermark: true });
    }
    return {
      ...result,
      appended,
      durationMs: Math.round(performance.now() - started),
      appliedOp,
      ownActive,
    };
  }

  async function pushPage(page) {
    const started = performance.now();
    engine.setLocal(page);
    await store.ensureLayout();
    await requireActive('Push');
    const remoteBefore = await cloudPage(page.id);
    const hadBaseBefore = Boolean(engine.basePage(page.id));
    const result = await engine.push(page);
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return { ...result, durationMs: Math.round(performance.now() - started), appliedOp };
    }
    conflicts.delete(page.id);
    const finalPage = result.page ?? page;
    const { appended, warning } = await finish(remoteBefore, finalPage, hadBaseBefore);
    return {
      ...result,
      page: finalPage,
      appended,
      warning,
      durationMs: Math.round(performance.now() - started),
      appliedOp,
    };
  }

  async function pushDirty() {
    const dirty = engine.listLocal()
      .filter((page) => page.id !== PROOF_PAGE_ID && engine.isDirty(page.id, page));
    const results = [];
    for (const page of dirty) results.push(await pushPage(page));
    return results;
  }

  async function resolvePage(page) {
    const conflict = conflicts.get(page.id);
    if (!conflict) throw new Error('No conflict is waiting for this page.');
    const started = performance.now();
    engine.setLocal(page);
    await store.ensureLayout();
    await requireActive('final-version upload');
    const remoteBefore = await cloudPage(page.id);
    const hadBaseBefore = Boolean(engine.basePage(page.id));
    const result = await engine.resolveWith(page, conflict.remoteRev);
    if (result.status === 'conflict') {
      conflicts.set(page.id, result);
      return { ...result, durationMs: Math.round(performance.now() - started), appliedOp };
    }
    conflicts.delete(page.id);
    const { appended, warning } = await finish(remoteBefore, page, hadBaseBefore);
    return {
      ...result, page, appended, warning,
      durationMs: Math.round(performance.now() - started), appliedOp,
    };
  }

  async function refreshDevices() {
    await store.ensureLayout();
    await syncPresence();
    const [cards, operations, snapshots] = await Promise.all([
      lifecycle.readPresenceCards(),
      lifecycle.readOperations(),
      lifecycle.readSnapshots(),
    ]);
    const own = cards.find((card) => card.deviceId === deviceId);
    if (own) { ownActive = own.active; appliedOp = Math.max(appliedOp, own.appliedOp); }
    return { cards, operations, snapshots, appliedOp, ownActive };
  }

  return {
    engine,
    lifecycle,
    pull,
    pushPage,
    pushDirty,
    resolvePage,
    refreshDevices,
    createLocalPage: ({ id, title = '', lines = [] }) => {
      const page = createPage({ id, title, lines });
      engine.setLocal(page);
      return page;
    },
    setLocal: (page) => engine.setLocal(page),
    getLocal: (id) => engine.getLocal(id),
    listLocal: () => engine.listLocal(),
    isDirty: (page) => engine.isDirty(page.id, page),
    conflictFor: (id) => conflicts.get(id) ?? null,
    conflicts: () => [...conflicts.values()],
    exportState: () => ({
      engine: engine.exportState(),
      appliedOp,
      pendingOps,
      conflicts: [...conflicts.entries()],
    }),
    importState: (state) => {
      engine.importState(state?.engine);
      appliedOp = Number.isInteger(state?.appliedOp) ? state.appliedOp : 0;
      pendingOps = Array.isArray(state?.pendingOps) ? state.pendingOps : [];
      conflicts = new Map(state?.conflicts ?? []);
    },
    status: () => ({ appliedOp, ownActive, pendingOps: [...pendingOps] }),
  };
}
