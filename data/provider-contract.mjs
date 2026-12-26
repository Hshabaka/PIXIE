// PIXIE data: provider contract shared by every store.
//   read(path) -> { text, rev } | null
//   write(path, text, expectedRev) -> { rev }
//     expectedRev null means create-only. A stale expectedRev is
//     rejected with code 'rev-mismatch'; it never overwrites.
//   list(prefix) -> sorted paths under the prefix
export class RevMismatch extends Error {
  constructor(path) { super(`revision mismatch: ${path}`); this.code = 'rev-mismatch'; this.path = path; }
}
