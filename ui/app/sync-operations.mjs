// PIXIE ui/app/sync-operations: composition only.
// Installs ui/app/sync/* responsibility modules in order on the
// shared ctx/S: scheduling, line delete, mirror, run, then events.
// UI imports Features and ui components only.
import { installSyncScheduling } from './sync/scheduling.mjs';
import { installSyncOutline } from './sync/delete-line.mjs';
import { installSyncMirror } from './sync/mirror.mjs';
import { installSyncRun } from './sync/run.mjs';
import { installSyncEvents } from './sync/events.mjs';

export function installSyncOperations(ctx) {
  installSyncScheduling(ctx);
  installSyncOutline(ctx);
  installSyncMirror(ctx);
  installSyncRun(ctx);
  installSyncEvents(ctx);
}
