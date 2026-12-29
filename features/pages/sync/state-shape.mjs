// PIXIE features/pages/sync/state-shape: the one mutable session state.
// Every module reads and writes this object through ctx.state; its shape
// lives here so a new field is added in one place.
export function createSessionState() {
    return {
      appliedOp: 0,
      ownActive: true,
      ownName: '',
      presenceKnown: false,
      pendingOps: [],
      conflicts: new Map(),
      heldIds: new Set(),
      pullIndex: null, // pageId -> rev from the latest scoped Pull index
      pullIndexComplete: false, // true only for a full scoped pages index, not write-seeded entries
      pullItemIds: new Map(), // pageId -> reviewed item id (conditional PUT guard is rev)
      pullHeldEntries: new Map(), // exact remote entries Pull already fetched
      ownCard: null, // persisted own presence card (rev seeds fresh stat)
      activeCheckedAt: 0, // fresh active check validity window start
      deferredWatermarkCheck: false, // clean fetched Pull owes one later check
      sequenceRefreshNeeded: false, // fetched Pull may hide other-device ops; refresh before allocating
      verifiedSnapshotSeq: null, // coverage proved by content readback this session
      locallyAuthoredUnknownTagIds: new Set(),
      presenceEnsurePromise: null, // one first-registration, never a race
      activeCheckPromise: null, // parallel pushes share one fresh stat
      finishQueue: Promise.resolve(), // operation-record appends never race
      presenceIdentityPromise: null, // own-card item id resolve overlapped with watermark
      ackPromise: null, // background deferred-watermark acknowledgement
      ownCardVerified: false, // persisted card rev trusted only after fresh check/write this session
      presenceRefreshPromise: null,
      ownAppendAckDebt: false, // own append in this sync earns background ack
      tagRefreshPromise: null, // unknown-tag display refresh off page-sync path
      queuedTagRefreshIds: new Set(),
      tagRefreshWarningState: '',
      lastTagRefresh: null,
    };
}
