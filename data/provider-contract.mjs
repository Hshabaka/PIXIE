// PIXIE data: provider contract shared by every store.
//   read(path) -> { text, rev } | null
//   write(path, text, expectedRev, options?) -> { rev, id? }
//     expectedRev null means create-only. A stale expectedRev is
//     rejected with code 'rev-mismatch'; it never overwrites.
//     options may carry a ledger reason and a known item id for
//     the sequence file; providers that cannot use them ignore
//     them without weakening the conditional-write rule.
//   list(prefix) -> sorted paths under the prefix
//   listEntries(prefix) -> [{ path, rev, id? }] scoped index
//   remove(path, expectedRev, { verify }) -> conditional delete; a stale
//     expectedRev is rejected and the file is left untouched.
//     verify:false is only for batch callers that verify absence
//     once with scoped indexes after parallel conditional deletes.
export class RevMismatch extends Error {
  constructor(path) { super(`revision mismatch: ${path}`); this.code = 'rev-mismatch'; this.path = path; }
}
