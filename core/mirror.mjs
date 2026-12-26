// PIXIE core: one-way backup mirror.
// OneDrive is the single sync reference. A mirror target (Dropbox)
// only receives copies of known app-folder files. Mirror content
// never feeds sync, never resolves conflicts, and never resurrects
// a page deleted from the reference. Normal mirroring is scoped to
// known folders and revision indexes; it never searches a drive.
// A persisted source-rev/target-rev pair proves a file unchanged
// since the last verified copy, so warm mirrors list indexes only
// and fetch nothing. First sight still compares exact bytes.
export const MIRROR_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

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

  async function mapBounded(items, worker, limit = 4) {
    let cursor = 0;
    async function run() {
      while (cursor < items.length) await worker(items[cursor++]);
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  }

  async function run() {
    const metrics = { listed: 0, fetched: 0, copied: 0, removed: 0, unchanged: 0, skipped: 0 };
    await mapBounded(folders, async (folder) => {
      const [sourceEntries, targetEntries] = await Promise.all([
        source.listEntries(`${folder}/`),
        target.listEntries(`${folder}/`),
      ]);
      metrics.listed += sourceEntries.length;
      const targetByPath = new Map(targetEntries.map((entry) => [entry.path, entry]));
      const sourcePaths = new Set(sourceEntries.map((entry) => entry.path));

      await mapBounded(sourceEntries, async (entry) => {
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
          const written = await target.write(entry.path, sourceFile.text, targetFile?.rev ?? existing.rev);
          known[entry.path] = { sourceRev: entry.rev, targetRev: written.rev, size };
        } else {
          const written = await target.write(
            entry.path, sourceFile.text, existing?.rev ?? null,
          );
          known[entry.path] = { sourceRev: entry.rev, targetRev: written.rev, size };
        }
        metrics.copied += 1;
      });

      // Deletions propagate only inside the known mirror folders,
      // and only from the reference to the mirror.
      await mapBounded(targetEntries.filter((entry) => !sourcePaths.has(entry.path)), async (entry) => {
        await target.remove(entry.path, entry.rev);
        delete known[entry.path];
        metrics.removed += 1;
      });
    });
    return { status: 'mirrored', metrics, state: { entries: { ...known } } };
  }

  return { run, exportState: () => ({ entries: { ...known } }) };
}
