// PIXIE features/pages/sync/push: Page Push: review/merge/conflict, parent-delete reparenting, related results, bounded-parallel dirty pushes.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { createPushDirty } from './push-dirty.mjs';
import { createPushOnePageInner } from './push-one.mjs';
import {
  reparentChildrenAfterDelete as reparentWithState,
  withRelatedResults as relatedWithState,
} from './push-related.mjs';

// ctx-contract: requires=requestSnapshot,state install-requires=state provides=pushDirty,pushOnePageInner,pushPageInner,reparentChildrenAfterDelete,withRelatedResults
export function installPush(ctx) {
  const S = ctx.state;
const pushOnePageInner = createPushOnePageInner(ctx, S);
const pushDirty = createPushDirty(ctx, S);

async function pushPageInner(page) {
  const started = performance.now();
  const requestsBefore = ctx.requestSnapshot();
  const result = await ctx.pushOnePageInner(page);
  if (!['synced', 'merged', 'already-deleted'].includes(result.status)
      || !(result.page ?? page).deleted) {
    return { ...result, relatedResults: [] };
  }
  const relatedResults = await reparentWithState(ctx, S, result.page ?? page);
  return relatedWithState(ctx, S, result, relatedResults, started, requestsBefore);
}

  Object.assign(ctx, {
    pushOnePageInner,
    pushPageInner,
    pushDirty,
    reparentChildrenAfterDelete: (page) => reparentWithState(ctx, S, page),
    withRelatedResults: (result, related, started, before) =>
      relatedWithState(ctx, S, result, related, started, before),
  });
}
