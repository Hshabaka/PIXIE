// PIXIE ui/app/external-state: cross-tab local state and return
// automation triggers. Installed by ui/app.mjs; update activation
// lives in ui/app/update.mjs.
import { parseLocalStateEnvelope } from '../../features/local-state/local-state.mjs';

// ctx-contract: requires=ACCOUNT_BINDING_KEY,APP_KEY,applyState,localState,render,scheduleAutomationTimer,state install-requires=ACCOUNT_BINDING_KEY,APP_KEY,localState,scheduleAutomationTimer,state provides=applyExternalState
export function installExternalState(ctx) {
  const { localState, APP_KEY, ACCOUNT_BINDING_KEY } = ctx;
  const S = ctx.state;
// Cross-tab local state: another tab's persist reloads here
// (dirty pages in this tab preserved on top), instead of this
// tab's next persist clobbering it. An externally erased blob
// means an account switch in another tab: freeze ctx.persist and
// reload into the new binding rather than resurrect old state.
let pendingExternalState = null;
let externalStateTimer = null;
function applyExternalState() {
  if (!pendingExternalState) return;
  if (S.syncing || S.mirrorRunning || S.quarantineResolving) {
    clearTimeout(externalStateTimer);
    externalStateTimer = setTimeout(applyExternalState, 500);
    return;
  }
  const envelope = pendingExternalState;
  pendingExternalState = null;
  if (localState.adoptExternal(envelope)) {
    ctx.applyState(envelope.state, { preserveDirtyPages: true });
    ctx.render();
    ctx.scheduleAutomationTimer();
  }
}
globalThis.addEventListener('storage', (event) => {
  if (event.key === ACCOUNT_BINDING_KEY) {
    ctx.render();
    return;
  }
  if (event.key !== APP_KEY) return;
  if (!event.newValue) {
    S.persistFrozen = true;
    location.reload();
    return;
  }
  try {
    const envelope = parseLocalStateEnvelope(event.newValue);
    if (!envelope || envelope.tabId === localState.tabId) return;
    pendingExternalState = envelope;
    applyExternalState();
  } catch { /* corrupt external blob: persist merge/backup path handles it */ }
});
globalThis.addEventListener('focus', ctx.scheduleAutomationTimer);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) ctx.scheduleAutomationTimer();
});
  Object.assign(ctx, { applyExternalState });
}
