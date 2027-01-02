// PIXIE data/dropbox/objects: the read half of the Dropbox store - read, stat and readContent, each with its revision guard and its stability check.
// Extracted from dropbox-store.mjs. The transport, the listing helpers and the
// counters are passed in, so this file owns only the object rules.
import { DropboxError } from './errors.mjs';
import { dropboxPath, apiArg } from './paths.mjs';
import { parseError } from './error-body.mjs';
import { RevMismatch } from '../provider-contract.mjs';

export function createReadObjects({
  request, rpc, metadata, stats,
}) {
  async function read(path) {
    const meta = await metadata(path);
    if (!meta) return null;
    stats.contentReads += 1;
    const text = await request('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: { 'Dropbox-API-Arg': apiArg({ path: dropboxPath(path) }) },
    }, true, async (response) => {
      if (response.status === 409) {
        const parsed = await parseError(response);
        if (parsed.reason.startsWith('path/not_found')) return null;
        throw new DropboxError(parsed.code,
          `Dropbox download failed for ${path}: ${parsed.detail}`, response.status);
      }
      if (!response.ok) {
        const parsed = await parseError(response);
        throw new DropboxError(parsed.code,
          `Dropbox download failed for ${path}: ${parsed.detail}`, response.status);
      }
      return response.text();
    });
    if (text === null) return null;
    const after = await metadata(path);
    if (!after || after.rev !== meta.rev) {
      throw new DropboxError('read-unstable', `${path} changed while it was being read. Try again.`);
    }
    return { text, rev: meta.rev, id: meta.id ?? null };
  }
  async function stat(path) {
    const meta = await metadata(path);
    return meta ? { rev: meta.rev ?? null, id: meta.id ?? null } : null;
  }
  async function readContent(path, { knownRev = null } = {}) {
    // Dropbox has no content-by-revision endpoint; download and
    // prove the revision still equals the caller's fresh revision.
    const entry = await read(path);
    if (entry && knownRev && entry.rev !== knownRev) throw new RevMismatch(path);
    return entry;
  }
  return { read, stat, readContent };
}
