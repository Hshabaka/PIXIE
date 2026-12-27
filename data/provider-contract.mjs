// PIXIE data: provider contract shared by every store.
//   ensureLayout() -> { folders, cached? }
//   read(path, options?) -> { text, rev, id? } | null
//   readContent(path, options?) -> { text, rev, id? } | null
//     Caller already holds a fresh revision; providers may avoid
//     duplicate metadata, but text/rev must still agree.
//   stat(path, options?) -> { rev, id? } | null (no content)
//   write(path, text, expectedRev, options?) -> { rev, id?, verification? }
//     expectedRev null means create-only. A stale expectedRev is
//     rejected with code 'rev-mismatch'; it never overwrites.
//     options may carry a ledger reason, a known item id for the
//     sequence file, and an upload-progress callback. Providers
//     that cannot use an option ignore it without weakening the
//     conditional-write rule.
//   list(prefix) -> sorted paths under the prefix
//   listEntries(prefix, options?) -> [{ path, rev, id?, size? }]
//     Scoped index only; sorted by path; never a drive search.
//   remove(path, expectedRev, { verify }) -> { removed, verified }
//     Conditional delete; a stale expectedRev is rejected and the
//     file is left untouched. verify:false is only for batch
//     callers that verify absence once with scoped indexes after
//     parallel conditional deletes.
//   stats() -> provider counters (shape is provider-specific)
// Optional capabilities (feature-detected, never required):
//   knownItem(path, expectedRev) -> { id, rev, parentId? } | null
//   clearCachedLayout() -> drops cached ids/upload sessions
export const PROVIDER_METHODS = Object.freeze([
  'ensureLayout', 'read', 'readContent', 'stat', 'write',
  'list', 'listEntries', 'remove', 'stats',
]);
export const OPTIONAL_PROVIDER_METHODS = Object.freeze([
  'knownItem', 'clearCachedLayout', 'listMirrorEntries',
]);
export const PROVIDER_CAPABILITIES = Object.freeze({
  conditionalWrite: true,
  conditionalRemove: true,
  scopedIndex: true,
  revisionStat: true,
  contentOnlyRead: true,
});
export function assertProviderContract(store, label = 'provider') {
  const missing = PROVIDER_METHODS.filter((method) => typeof store?.[method] !== 'function');
  if (missing.length) {
    const error = new Error(`${label} does not implement provider contract: ${missing.join(', ')}`);
    error.code = 'provider-contract-incomplete';
    error.missing = missing;
    throw error;
  }
  return store;
}
export class RevMismatch extends Error {
  constructor(path) { super(`revision mismatch: ${path}`); this.code = 'rev-mismatch'; this.path = path; }
}
