// PIXIE core: one-way backup mirror.
// OneDrive is the single sync reference. A mirror target (Dropbox)
// only receives copies of known app-folder files. Mirror content
// never feeds sync, never resolves conflicts, and never resurrects
// a page deleted from the reference. Normal mirroring is scoped to
// known folders and revision indexes; it never searches a drive.
export const MIRROR_FOLDERS = Object.freeze([
  'pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files',
]);

export function createMirror({ source, target, folders = MIRROR_FOLDERS } = {}) {
  if (!source?.listEntries || !source?.read) throw new Error('mirror source requires listEntries/read');
  if (!target?.listEntries || !target?.read || !target?.write || !target?.remove) {
    throw new Error('mirror target requires listEntries/read/write/remove');
  }

  async function run() {
    const metrics = { listed: 0, fetched: 0, copied: 0, removed: 0, unchanged: 0 };
    for (const folder of folders) {
      const [sourceEntries, targetEntries] = await Promise.all([
        source.listEntries(`${folder}/`),
        target.listEntries(`${folder}/`),
      ]);
      metrics.listed += sourceEntries.length;
      const targetByPath = new Map(targetEntries.map((entry) => [entry.path, entry]));
      const sourcePaths = new Set(sourceEntries.map((entry) => entry.path));

      for (const entry of sourceEntries) {
        const existing = targetByPath.get(entry.path);
        const sourceFile = await source.read(entry.path);
        if (!sourceFile) continue;
        metrics.fetched += 1;
        if (existing) {
          const targetFile = await target.read(entry.path);
          if (targetFile?.text === sourceFile.text) { metrics.unchanged += 1; continue; }
          await target.write(entry.path, sourceFile.text, targetFile?.rev ?? existing.rev);
        } else {
          await target.write(entry.path, sourceFile.text, null);
        }
        metrics.copied += 1;
      }

      // Deletions propagate only inside the known mirror folders,
      // and only from the reference to the mirror.
      for (const entry of targetEntries) {
        if (sourcePaths.has(entry.path)) continue;
        await target.remove(entry.path, entry.rev);
        metrics.removed += 1;
      }
    }
    return { status: 'mirrored', metrics };
  }

  return { run };
}
