// PIXIE core/sync/pull: scoped delta Pull over pages/ index only.
// Changed pages fetched bounded-parallel; dirty local edits held,
// never overwritten; delete/restore/absent signals named.
// Installed on shared ctx/S; request budgets unchanged.
import { parsePage } from '../page.mjs';
import { assertRecordFilename, recordIdFromPath } from '../schema-registry.mjs';

// ctx-contract: requires=bumpLocal,isDirty,state,store install-requires=state provides=pull
export function installSyncPull(ctx) {
  const S = ctx.state;
async function pull({ onOperationSignal = null, onNoFetch = null } = {}) {
    // Scoped delta pull: only the known pages/ index is listed, with
    // revisions. Unchanged pages are not fetched. There is never a
    // search or scan of the whole drive or whole app folder here.
    const started = performance.now();
    const entries = ctx.store.listEntries
      ? await ctx.store.listEntries('pages/')
      : (await ctx.store.list('pages/')).map((path) => ({ path, rev: null }));
    const indexMs = Math.round(performance.now() - started);
    const fetchStarted = performance.now();
    const pulled = [];
    const held = []; // remote changed while a local edit is unsynced
    const heldEntries = {}; // id -> exact remote entry already fetched by Pull
    const absentNow = [];
    const newlyAbsent = [];
    const operationSignals = []; // delete/restore/absent transitions only
    const remoteIds = new Set();
    let fetched = 0;
    let unchanged = 0;
    const changed = [];

    for (const item of entries) {
      const id = recordIdFromPath('page', item.path);
      if (!id) {
        const error = new Error(`malformed page filename: ${item.path}`);
        error.code = 'malformed-page-filename';
        throw error;
      }
      remoteIds.add(id);
      const known = S.base.get(id);
      if (item.rev && known?.rev === item.rev) {
        if (item.id && known.id !== item.id) S.base.set(id, { ...known, id: item.id });
        S.absent.delete(id);
        unchanged += 1;
        continue;
      }
      changed.push(item);
    }

    // A changed page whose exact base was deleted (or which was
    // known absent and reappears), or a known page missing from
    // the index, is a likely restore/absent lifecycle transition.
    // Signal before fetching contents so the read-only watermark
    // check overlaps page fetches instead of running serially
    // after them (live mobile ack was 5025ms/6, almost fully
    // serial). Ordinary edits from a live base never signal here;
    // acknowledgement still waits for the proven transition and
    // clean state in the session.
    if (changed.some((item) => {
      const id = recordIdFromPath('page', item.path);
      return S.base.get(id)?.page.deleted || S.absent.has(id);
    }) || [...S.base.keys(), ...S.absent].some((id) => !remoteIds.has(id))) {
      onOperationSignal?.();
    }

    if (!changed.length) onNoFetch?.();

    // Independent changed pages are read with bounded parallelism.
    // All workers settle before a failure is thrown: an early
    // rejection (for example one page this build cannot parse)
    // must not abandon sibling reads mid-flight, because their
    // requests would land in the ledger after diagnostics already
    // snapshotted it, and pages that did fetch cleanly are applied
    // so the retry only refetches what actually failed.
    let cursor = 0;
    async function worker() {
      while (cursor < changed.length) {
        const item = changed[cursor++];
        const entry = await ctx.store.read(item.path);
        if (!entry) continue;
        fetched += 1;
        const remote = assertRecordFilename('page', item.path, parsePage(entry.text));
        remoteIds.add(remote.id);
        const baseBefore = S.base.get(remote.id)?.page;
        if (remote.deleted && !baseBefore?.deleted) {
          operationSignals.push({ type: 'delete', pageId: remote.id }); onOperationSignal?.();
        } else if (!remote.deleted && (baseBefore?.deleted || S.absent.has(remote.id))) {
          operationSignals.push({ type: 'restore', pageId: remote.id }); onOperationSignal?.();
        }
        if (!ctx.isDirty(remote.id)) {
          S.local.set(remote.id, remote); ctx.bumpLocal(remote.id);
          S.base.set(remote.id, { page: remote, rev: entry.rev, id: entry.id ?? item.id ?? null });
          S.absent.delete(remote.id);
          pulled.push(remote.id);
        } else {
          // Never overwrite an unsynced local edit on pull. The push
          // path reviews, merges, or surfaces the conflict instead.
          held.push(remote.id);
          heldEntries[remote.id] = { page: remote, rev: entry.rev, id: entry.id ?? item.id ?? null };
        }
      }
    }
    const settled = await Promise.allSettled(Array.from(
      { length: Math.min(4, changed.length) },
      () => worker(),
    ));
    const failure = settled.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;

    // A known page missing from the store was permanently removed
    // after deletion cleanup. A clean device accepts that state; a
    // dirty returning device keeps its edit for explicit review.
    for (const id of new Set([...S.base.keys(), ...S.local.keys(), ...S.absent])) {
      if (remoteIds.has(id)) continue;
      // A brand-new local page that was never synced (no base, not
      // known-absent) is simply pending upload. It is not held and
      // was not permanently removed; treating it as held left a
      // stale review-needed status after its first Push succeeded.
      if (!S.base.has(id) && !S.absent.has(id)) continue;
      if (ctx.isDirty(id)) {
        if (!held.includes(id)) held.push(id);
        if (!S.absent.has(id)) {
          newlyAbsent.push(id);
          operationSignals.push({ type: 'S.absent', pageId: id }); onOperationSignal?.();
        }
        absentNow.push(id);
        continue;
      }
      const mine = S.local.get(id) ?? S.base.get(id)?.page;
      if (mine) { S.local.set(id, { ...mine, deleted: true }); ctx.bumpLocal(id); }
      S.base.delete(id);
      if (!S.absent.has(id)) {
        pulled.push(id);
        newlyAbsent.push(id);
        operationSignals.push({ type: 'S.absent', pageId: id }); onOperationSignal?.();
      }
      S.absent.add(id);
      absentNow.push(id);
    }

    return {
      pulled, held, heldEntries, absent: absentNow, newlyAbsent,
      // Ordinary remote edits carry no lifecycle signal, so Pull
      // must not read the operation log or write presence for
      // them. Delete/restore/newly-absent transitions do, because
      // applied-operation accounting may need to advance.
      operationReview: {
        needed: operationSignals.length > 0,
        signals: operationSignals,
      },
      // Scoped index revisions from this Pull. Push may reuse a
      // revision that still equals the exact base instead of paying
      // a separate review read; the conditional write (If-Match)
      // still guards any writer landing after the index, and a
      // mismatch falls back to a fresh review/merge/conflict.
      index: entries.map((item) => ({
        id: recordIdFromPath('page', item.path),
        rev: item.rev ?? null,
        itemId: item.id ?? null,
      })),
      metrics: { listed: entries.length, fetched, unchanged, changed: changed.length },
      timings: { indexMs, fetchMs: Math.round(performance.now() - fetchStarted) },
    };
  }

  Object.assign(ctx, { pull });
}
