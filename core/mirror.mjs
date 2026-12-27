// PIXIE core: one-way backup mirror.
// OneDrive is the single sync reference. A mirror target (Dropbox)
// only receives copies of known app-folder files. Mirror content
// never feeds sync, never resolves conflicts, and never resurrects
// a page deleted from the reference. Normal mirroring is scoped to
// known folders and revision indexes; it never searches a drive.
// A persisted source-rev/target-rev pair proves a file unchanged
// since the last verified copy, so warm mirrors list indexes only
// and fetch nothing. First sight still compares exact bytes.
//
// Resume/idempotency: a partial run keeps its progress. Per-file
// failures are collected instead of aborting the whole mirror, the
// thrown MirrorError carries the partial state and metrics for the
// caller to persist, and the next run resumes from recorded
// revision pairs plus exact-byte adoption of files a previous run
// already copied. A target that changed under the mirror (another
// device mirroring, a presence card advancing) is re-read once:
// identical bytes are adopted, different bytes are overwritten
// conditionally on the fresh revision, because the reference —
// never the mirror — decides content.
import { mapBounded } from './bounded-map.mjs';

export const MIRROR_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

export class MirrorError extends Error {
  constructor(failures, metrics, state) {
    const first = failures[0];
    super(`mirror incomplete: ${failures.length} file(s) failed; `
      + `first ${first.path}: ${first.error?.message ?? first.error}`);
    this.code = 'mirror-incomplete';
    this.failures = failures;
    this.metrics = metrics;
    this.state = state;
  }
}

export function normalizeMirrorState(raw = {}) {
  const entries = {};
  for (const [path, entry] of Object.entries(raw?.entries ?? {})) {
    if (typeof path !== 'string' || !entry
        || typeof entry.sourceRev !== 'string' || typeof entry.targetRev !== 'string') continue;
    entries[path] = {
      sourceRev: entry.sourceRev,
      targetRev: entry.targetRev,
      size: Number.isFinite(entry.size) ? entry.size : null,
    };
  }
  return { entries };
}

export function createMirror({ source, target, folders = MIRROR_FOLDERS, state = null } = {}) {
  if (!source?.listEntries || !source?.read) throw new Error('mirror source requires listEntries/read');
  if (!target?.listEntries || !target?.read || !target?.write || !target?.remove) {
    throw new Error('mirror target requires listEntries/read/write/remove');
  }
  const known = normalizeMirrorState(state).entries;

  // Write with one fresh-revision retry: the target may have been
  // created or advanced after the index listing (partial earlier
  // run, second device mirroring). Identical bytes adopt; the
  // reference content wins conditionally on the fresh revision.
  async function writeResilient(path, text, expectedRev) {
    try {
      return await target.write(path, text, expectedRev);
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
      const current = await target.read(path);
      if (current?.text === text) return { rev: current.rev, id: current.id ?? null, adopted: true };
      return target.write(path, text, current?.rev ?? null);
    }
  }
  async function removeResilient(path, expectedRev) {
    try {
      return await target.remove(path, expectedRev);
    } catch (error) {
      if (error?.code !== 'rev-mismatch') throw error;
      const current = await target.stat(path);
      if (!current) return { removed: true, verified: true, adopted: true };
      return target.remove(path, current.rev);
    }
  }

  async function run() {
    const metrics = { listed: 0, fetched: 0, copied: 0, removed: 0, unchanged: 0, skipped: 0, failed: 0 };
    const failures = [];
    const guard = async (path, fn) => {
      try {
        await fn();
      } catch (error) {
        metrics.failed += 1;
        failures.push({ path, error });
      }
    };
    // One recursive index per provider when both support it
    // (2 listings total); otherwise the scoped per-folder indexes.
    let recursive = null;
    if (source.listMirrorEntries && target.listMirrorEntries) {
      try {
        const [sourceAll, targetAll] = await Promise.all([
          source.listMirrorEntries(folders),
          target.listMirrorEntries(folders),
        ]);
        recursive = { sourceAll, targetAll };
      } catch (error) {
        metrics.failed += 1;
        failures.push({ path: 'mirror-index', error });
        const resultState = { entries: { ...known } };
        throw new MirrorError(failures, metrics, resultState);
      }
    }
    await mapBounded(folders, async (folder) => {
      let sourceEntries;
      let targetEntries;
      if (recursive) {
        sourceEntries = recursive.sourceAll.filter((e) => e.path.startsWith(`${folder}/`));
        targetEntries = recursive.targetAll.filter((e) => e.path.startsWith(`${folder}/`));
      } else {
        try {
          [sourceEntries, targetEntries] = await Promise.all([
            source.listEntries(`${folder}/`),
            target.listEntries(`${folder}/`),
          ]);
        } catch (error) {
          metrics.failed += 1;
          failures.push({ path: `${folder}/`, error });
          return;
        }
      }
      metrics.listed += sourceEntries.length;
      const targetByPath = new Map(targetEntries.map((entry) => [entry.path, entry]));
      const sourcePaths = new Set(sourceEntries.map((entry) => entry.path));

      await mapBounded(sourceEntries, (entry) => guard(entry.path, async () => {
        const existing = targetByPath.get(entry.path);
        const recorded = known[entry.path];
        if (existing && recorded
            && recorded.sourceRev === entry.rev && recorded.targetRev === existing.rev
            && (recorded.size === null || entry.size === undefined || recorded.size === entry.size)) {
          metrics.unchanged += 1;
          metrics.skipped += 1;
          return;
        }
        const sourceFile = await source.read(entry.path);
        if (!sourceFile) { delete known[entry.path]; return; }
        metrics.fetched += 1;
        const size = new TextEncoder().encode(sourceFile.text).length;
        if (existing && (existing.size === undefined || existing.size === size)) {
          const targetFile = await target.read(entry.path);
          metrics.fetched += 1;
          if (targetFile?.text === sourceFile.text) {
            known[entry.path] = { sourceRev: entry.rev, targetRev: targetFile.rev, size };
            metrics.unchanged += 1;
            return;
          }
          const written = await writeResilient(entry.path, sourceFile.text, targetFile?.rev ?? existing.rev);
          known[entry.path] = { sourceRev: entry.rev, targetRev: written.rev, size };
          if (written.adopted) { metrics.unchanged += 1; return; }
        } else {
          const written = await writeResilient(entry.path, sourceFile.text, existing?.rev ?? null);
          known[entry.path] = { sourceRev: entry.rev, targetRev: written.rev, size };
          if (written.adopted) { metrics.unchanged += 1; return; }
        }
        metrics.copied += 1;
      }));

      // Deletions propagate only inside the known mirror folders,
      // and only from the reference to the mirror.
      await mapBounded(
        targetEntries.filter((entry) => !sourcePaths.has(entry.path)),
        (entry) => guard(entry.path, async () => {
          await removeResilient(entry.path, entry.rev);
          delete known[entry.path];
          metrics.removed += 1;
        }),
      );
    });
    const resultState = { entries: { ...known } };
    if (failures.length) throw new MirrorError(failures, metrics, resultState);
    return { status: 'mirrored', metrics, state: resultState };
  }

  return { run, exportState: () => ({ entries: { ...known } }) };
}
