// PIXIE data: in-memory store implementing the provider contract.
// Stands in for OneDrive in tests with synthetic data only. The
// contract every real provider must honour:
//   read(path) -> { text, rev } | null
//   write(path, text, expectedRev) -> { rev }
//     expectedRev null means create-only. A stale expectedRev is
//     rejected with code 'rev-mismatch'; it never overwrites.
import { RevMismatch } from '../data/provider-contract.mjs';
export { RevMismatch };

export function createMemoryStore() {
  const files = new Map();
  let counter = 0;
  return {
    async ensureLayout() {
      return { folders: ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files'], cached: true };
    },
    async read(path) {
      const entry = files.get(path);
      return entry ? { text: entry.text, rev: entry.rev, id: `memory:${path}` } : null;
    },
    async readContent(path) {
      const entry = files.get(path);
      return entry ? { text: entry.text, rev: entry.rev, id: `memory:${path}` } : null;
    },
    async stat(path) {
      const entry = files.get(path);
      return entry ? { rev: entry.rev, id: `memory:${path}` } : null;
    },
    async write(path, text, expectedRev, _options = {}) {
      const entry = files.get(path);
      if ((entry?.rev ?? null) !== (expectedRev ?? null)) throw new RevMismatch(path);
      const rev = `rev-${++counter}`;
      files.set(path, { text, rev });
      return { rev, id: `memory:${path}` };
    },
    async list(prefix) {
      return [...files.keys()].filter((p) => p.startsWith(prefix)).sort();
    },
    async listEntries(prefix) {
      return [...files.entries()]
        .filter(([path]) => path.startsWith(prefix))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, entry]) => ({
          path, rev: entry.rev, id: `memory:${path}`,
          size: new TextEncoder().encode(entry.text).length,
        }));
    },
    async listMirrorEntries(folders) {
      const allowed = new Set(folders);
      return [...files.entries()]
        .filter(([path]) => allowed.has(path.split('/')[0]) && path.split('/').length === 2)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, entry]) => ({
          path, rev: entry.rev, id: `memory:${path}`,
          size: new TextEncoder().encode(entry.text).length,
        }));
    },
    async remove(path, expectedRev, { verify = true } = {}) {
      const entry = files.get(path);
      if (!entry || entry.rev !== expectedRev) throw new RevMismatch(path);
      files.delete(path);
      return { removed: true, verified: Boolean(verify) };
    },
    stats() { return { files: files.size }; },
    paths() { return [...files.keys()].sort(); },
  };
}
