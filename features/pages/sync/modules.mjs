// PIXIE features/pages/sync/modules: the one place that says which sync modules a session installs and in what order.
// Extracted from sync-session.mjs. Order matters: the version guard wraps
// requireActive, so it is installed after the presence guard.
import { installMetrics } from './metrics.mjs';
import { installSessionState } from './session-state.mjs';
import { installRelations } from './relations.mjs';
import { installBackground } from './background.mjs';
import { installPresenceGuard } from './presence-guard.mjs';
import { installVersionGuard } from './version-guard.mjs';
import { installTransitions } from './transitions.mjs';
import { installPull } from './pull.mjs';
import { installPush } from './push.mjs';
import { installOperations } from './operations.mjs';
import { installMaintenance } from './maintenance.mjs';

export function installSyncModules(ctx) {
  installMetrics(ctx);
  installSessionState(ctx);
  installRelations(ctx);
  installBackground(ctx);
  installPresenceGuard(ctx);
  // Wraps requireActive, so it is installed after the presence
  // guard: activation first, then the old-build fence.
  installVersionGuard(ctx);
  installTransitions(ctx);
  installPull(ctx);
  installPush(ctx);
  installOperations(ctx);
  installMaintenance(ctx);
}
