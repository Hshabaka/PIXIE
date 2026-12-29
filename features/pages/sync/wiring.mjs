// PIXIE features/pages/sync/wiring: the two things a session wires after its modules are installed - the tag session that shares this session's ledger and guards, and the measured operation wrappers.
// Extracted from sync-session.mjs. ctx is passed in.
export function wireSession(ctx, { createTagSession, store, engine }) {
  // Tag definitions live in their own session over the tags/
  // scope. It shares this session's measured ledger, active
  // guard, and page Pull/Push, so every tag operation reports
  // the same explicit budget evidence as a page sync.
  ctx.tagSession = createTagSession({
    store,
    listPages: () => engine.listLocal(),
    pushPage: (page) => ctx.pushPage(page),
    pullPages: () => ctx.pull(),
    requireActive: (action) => ctx.requireActive(action),
    measured: ctx.measured,
    requestSnapshot: ctx.requestSnapshot,
    requestDelta: ctx.requestDelta,
  });

  ctx.pull = () => ctx.measured('pull', ctx.pullInner);
  ctx.pushPage = (page) => ctx.measured('push', () => ctx.pushPageInner(page));
  ctx.syncAll = () => ctx.measured('sync', ctx.syncAllInner);
  ctx.resolvePage = (page) => ctx.measured('resolve', () => ctx.resolvePageInner(page));
  ctx.refreshDevices = () => ctx.measured('refresh-devices', ctx.refreshDevicesInner);

  // Facade only: raw engine/lifecycle never leak to UI or
  // tests. Callers get named operations (markAbsent,
  // setDeviceActive, readOperations) and the injected tag port.
}
