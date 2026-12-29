// PIXIE data: Dropbox app-folder store for the one-way mirror.
// Implements the provider contract over Dropbox API v2 with scoped
// app-folder access. App-folder paths are chrooted: the root list
// path is "" and file paths are "/<folder>/<file>" relative to the
// app folder, never "/Apps/<name>/...". Paths are known PIXIE
// paths only; this store never searches the account.
//
// Dropbox namespace locks make parallel state-modifying calls fail
// with 429 too_many_write_operations, so every create-folder,
// upload, and delete through this store is serialized on one queue
// (reads stay parallel). Conditional writes: create uses mode add,
// update uses mode update with the revision last read, both with
// strict_conflict, and every write is read back and compared. A
// 429/503 write is retried bounded times; before a retry the
// target is re-read, so an attempt that actually committed (or a
// concurrent mirror that wrote identical bytes) is adopted
// idempotently instead of conflicting. Delete carries parent_rev.
//
// Error bodies are parsed as Dropbox really sends them: 409 JSON
// {error_summary,error,user_message}, 400 plaintext, 429 JSON or
// plaintext. The surfaced reason is never blank: summary, error
// tag hierarchy, user message, plaintext, then HTTP status, with
// the X-Dropbox-Request-Id when present.

import { DropboxError, DROPBOX_TIMEOUT_MS } from './dropbox/errors.mjs';
import { createTransport } from './dropbox/transport.mjs';
import { createListing } from './dropbox/listing.mjs';
import { createReadObjects } from './dropbox/objects.mjs';
import { createWriteObjects } from './dropbox/objects-write.mjs';

export { DropboxError, DROPBOX_TIMEOUT_MS };

export function createDropboxStore({
  auth,
  fetchFn = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  timeoutMs = DROPBOX_TIMEOUT_MS,
} = {}) {
  if (!auth?.getAccessToken) throw new Error('dropbox store requires auth');
  const { request, rpc, withWriteRetry, serializeWrite, stats } = createTransport({
    auth, fetchFn, sleep, timeoutMs,
  });

  const {
    metadata, folderExists, createFolder, createFolderUnlocked, ensureLayout, listEntries, list,
  } = createListing({ rpc, serializeWrite, withWriteRetry });

  // The mirror's own listing stays here: one recursive app-folder
  // listing filtered to the known folders, instead of one per folder.
  // One recursive app-folder listing for the mirror, filtered to
  // the known folders, instead of one listing per folder.
  async function listMirrorEntries(folders) {
    const allowed = new Set(folders);
    const entries = [];
    let page = await rpc('files/list_folder', {
      path: '', recursive: true, include_deleted: false, limit: 2000,
    });
    while (page) {
      for (const entry of page.entries ?? []) {
        if (entry['.tag'] !== 'file') continue;
        const path = String(entry.path_display ?? '').replace(/^\//, '');
        const parts = path.split('/');
        if (parts.length !== 2 || !allowed.has(parts[0])) continue;
        entries.push({
          path, rev: entry.rev ?? null, id: entry.id ?? null,
          ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
        });
      }
      if (!page.has_more) break;
      page = await rpc('files/list_folder/continue', { cursor: page.cursor });
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }

  const { read, stat, readContent } = createReadObjects({ request, rpc, metadata, stats });
  const { write, remove } = createWriteObjects({
    request, rpc, serializeWrite, withWriteRetry, metadata, createFolderUnlocked, read, stats,
  });

  return { ensureLayout, read, readContent, stat, write, list, listEntries, listMirrorEntries, remove, stats: () => ({ ...stats }) };
}
