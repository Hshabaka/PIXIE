// PIXIE data/dropbox/objects-write: the write half of the Dropbox store - upload, write and remove, each with its conditional guard and its read-back proof.
// Extracted from dropbox-store.mjs. The transport, the listing helpers, the
// read side and the counters are passed in.
import { DropboxError } from './errors.mjs';
import { dropboxPath, apiArg } from './paths.mjs';
import { parseError } from './error-body.mjs';
import { RevMismatch } from '../provider-contract.mjs';

export function createWriteObjects({
  request, rpc, serializeWrite, withWriteRetry, metadata, createFolderUnlocked, read, stats,
}) {
  async function uploadOnce(path, text, expectedRev) {
    stats.writes += 1;
    return request('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': apiArg({
          path: dropboxPath(path),
          mode: expectedRev ? { '.tag': 'update', update: expectedRev } : 'add',
          autorename: false,
          mute: true,
          strict_conflict: true,
        }),
      },
      body: new TextEncoder().encode(text),
    }, true, async (response) => {
      if (!response.ok) {
        const parsed = await parseError(response);
        // Only a real path conflict is a revision mismatch; a missing
        // parent, quota, scope, or lock refusal keeps its own reason.
        if (response.status === 409 && parsed.reason.startsWith('path/conflict')) {
          throw new RevMismatch(path);
        }
        const error = new DropboxError(parsed.code,
          `Dropbox upload failed for ${path}: ${parsed.detail}`, response.status);
        error.reason = parsed.reason;
        error.retryAfter = parsed.retryAfter;
        throw error;
      }
      return response.json().catch(() => ({}));
    });
  }
  async function write(path, text, expectedRev, _options = {}) {
    const existing = await metadata(path);
    if ((expectedRev ?? null) === null && existing) throw new RevMismatch(path);
    if ((expectedRev ?? null) !== null && (!existing || existing.rev !== expectedRev)) throw new RevMismatch(path);
    const payload = await serializeWrite(() => withWriteRetry(
      async () => {
        try {
          return await uploadOnce(path, text, expectedRev);
        } catch (error) {
          // Parent folder deleted (or never created) between layout
          // and upload: create it once and retry the same
          // conditional upload instead of failing the mirror.
          if (error?.status === 409 && String(error.reason ?? '').startsWith('path/not_found')) {
            await createFolderUnlocked(path.split('/')[0]);
            return uploadOnce(path, text, expectedRev);
          }
          throw error;
        }
      },
      async () => {
        // A 429/503 attempt may still have committed, and a
        // concurrent mirror may have written the same bytes:
        // adopt identical content instead of conflicting.
        const current = await read(path).catch(() => null);
        return current?.text === text ? { id: current.id } : null;
      },
    ));
    const saved = await read(path);
    if (!saved || saved.text !== text) {
      throw new DropboxError('write-unverified', `${path} was uploaded to Dropbox but reading it back did not match.`);
    }
    return { rev: saved.rev, id: payload.id ?? saved.id ?? null };
  }
  async function remove(path, expectedRev, { verify = true } = {}) {
    const existing = await metadata(path);
    if (!existing || existing.rev !== expectedRev) throw new RevMismatch(path);
    stats.removes += 1;
    await serializeWrite(() => withWriteRetry(async () => {
      try {
        await rpc('files/delete_v2', { path: dropboxPath(path), parent_rev: expectedRev });
      } catch (error) {
        if (String(error.reason ?? '').startsWith('path_lookup/conflict')) throw new RevMismatch(path);
        throw error;
      }
    }, async () => {
      // Committed-then-refused delete: absence is the goal state.
      return (await metadata(path).catch(() => null)) ? null : { removed: true };
    }));
    if (!verify) return { removed: true, verified: false };
    const after = await metadata(path);
    if (after) throw new DropboxError('delete-unverified', `${path} still exists in Dropbox after delete.`);
    return { removed: true, verified: true };
  }

  return { write, remove };
}
