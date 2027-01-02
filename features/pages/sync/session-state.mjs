// PIXIE features/pages/sync/session-state: Presence-card memory, acknowledgement debt, and locally authored unknown-tag tracking.
// Installed by sync-session.mjs on the shared ctx and S (the one
// mutable session state object). Cross-module calls go through
// ctx; no module keeps a private copy of another module's state.
import { PROOF_PAGE_ID } from '../page-library.mjs';

// ctx-contract: requires=deviceId,engine,lifecycle,readOwnPresence,state,tagSession install-requires=state provides=acknowledgementDebt,cleanForAcknowledgement,dirtyPageIds,rememberCard,rememberLocallyAuthoredUnknownTags,startPresenceIdentity,startPresenceRefresh
export function installSessionState(ctx) {
  const S = ctx.state;
function rememberCard(card, verified = false) {
  if (!card) return card;
  if (card.rev) S.ownCard = card;
  if (verified) S.ownCardVerified = true;
  S.ownActive = card.active;
  S.ownName = card.name && card.name !== ctx.deviceId ? card.name : S.ownName;
  S.presenceKnown = true;
  S.appliedOp = Math.max(S.appliedOp, card.appliedOp);
  return card;
}

function dirtyPageIds() {
  return ctx.engine.dirtyIds(PROOF_PAGE_ID);
}
// Local appliedOp ahead of the persisted own presence card is
// itself acknowledgement debt, even when the flag was never set
// (own delete/restore appends defer their presence write; live
// mobile reached local op 27 while its card stayed at 22 and
// clean syncs paid one pages-index with no ack). Deriving the
// debt from that gap repairs already-persisted state on reload.
function acknowledgementDebt() {
  return S.deferredWatermarkCheck
    || (S.ownCard !== null && S.appliedOp > (S.ownCard.appliedOp ?? 0));
}
function cleanForAcknowledgement(held = S.heldIds) {
  return !S.pendingOps.length && !held.length && !S.conflicts.size
    && !ctx.dirtyPageIds().length
    && !ctx.tagSession.heldIssues().length && !ctx.tagSession.conflicts().length;
}
// A persisted own card from before item-id persistence has no
// id, so its acknowledgement write would pay a serial
// presence-resolve-index after the watermark check (live mobile
// ack 5025ms/6). Start that one scoped devices index in
// parallel with the watermark/page fetches instead; only an
// exact revision match seeds the id.
function startPresenceIdentity() {
  if (!S.ownCard || S.ownCard.id || S.presenceIdentityPromise || !S.ownCardVerified) return; // unverified card refresh seeds id too
  S.presenceIdentityPromise = ctx.lifecycle.resolvePresenceIdentity(ctx.deviceId, S.ownCard.rev)
    .then((resolved) => {
      if (resolved?.id && S.ownCard && resolved.rev === S.ownCard.rev) {
        S.ownCard = { ...S.ownCard, id: resolved.id };
      }
    }, () => {})
    .finally(() => { S.presenceIdentityPromise = null; });
}
// A persisted own-card revision can be stale after reload (a
// background ack or another tab wrote presence after the last
// persist). Live ack Pull paid a serial presence PUT 412, stat,
// content refresh, and second PUT (3769ms/8). Refresh the card
// once, overlapped with the watermark/page fetches, before the
// first acknowledgement write of the session; once verified or
// written here, later acks pay no stat. Deactivation found by
// the refresh blocks the ack instead of reactivating.
function startPresenceRefresh() {
  if (S.ownCardVerified || S.presenceRefreshPromise || !S.ownCard) return S.presenceRefreshPromise;
  S.presenceRefreshPromise = ctx.readOwnPresence()
    .then((card) => ({ card }), (error) => ({ error }))
    .finally(() => { S.presenceRefreshPromise = null; });
  return S.presenceRefreshPromise;
}
function rememberLocallyAuthoredUnknownTags() {
  // An unknown id this device added locally must not tax its
  // Push or later syncs merely because the page then became a
  // synced base page. Remote/base references not authored here
  // still earn exactly one scoped definition refresh.
  for (const page of ctx.engine.listLocal()) {
    if (page.deleted) continue;
    const baseTags = new Set(ctx.engine.basePage(page.id)?.tags ?? []);
    for (const id of page.tags ?? []) {
      if (!baseTags.has(id) && !ctx.tagSession.get(id)) {
        S.locallyAuthoredUnknownTagIds.add(id);
      }
    }
  }
  const referenced = new Set([
    ...ctx.engine.listLocal().flatMap((page) => page.tags ?? []),
    ...ctx.engine.listBase().flatMap((page) => page.tags ?? []),
  ]);
  for (const id of [...S.locallyAuthoredUnknownTagIds]) {
    if (!referenced.has(id) || ctx.tagSession.get(id)) {
      S.locallyAuthoredUnknownTagIds.delete(id);
    }
  }
}

  Object.assign(ctx, { rememberCard, dirtyPageIds, acknowledgementDebt, cleanForAcknowledgement, startPresenceIdentity, startPresenceRefresh, rememberLocallyAuthoredUnknownTags });
}
