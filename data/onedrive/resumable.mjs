// PIXIE data/onedrive/resumable: The large-file branch of a write: upload-session reuse, chunked PUT, and the final commit poll.
// Extracted from write.mjs so the resumable path has one owner. It keeps
// the same guards (expected revision, digest, expiry) and the same
// error contract; nothing else changes.
import { SELECT, ONEDRIVE_CACHE_CONTRACT, OneDriveError } from './paths.mjs';
import { RevMismatch } from '../provider-contract.mjs';

// ctx-contract: requires=bytesDigest,checkedUploadUrl,fetchFn,graph,invalidateChildren,now,resolveItem,uploadBytes,uploadStatus,verifiedWrite install-requires=- provides=-
export function createResumableUpload(ctx, S) {
  async function putResumableUpload(path, text, bytes, expectedRev, options, item, parentId, name, kind, reason) {
    const digest = await ctx.bytesDigest(bytes);
    let resumable = S.uploadSessions.get(path);
    let initialOffset = 0;
    if (resumable && (resumable.digest !== digest
        || resumable.length !== bytes.length
        || resumable.expectedRev !== (expectedRev ?? null)
        || resumable.expiresAt <= ctx.now())) {
      S.uploadSessions.delete(path);
      resumable = null;
    }
    if (resumable) {
      const status = await ctx.uploadStatus(resumable.uploadUrl);
      if (status.gone || status.complete || !Number.isFinite(status.offset)) {
        S.uploadSessions.delete(path);
        resumable = null;
      } else {
        initialOffset = status.offset;
      }
    }
    if (!resumable) {
      let session;
      try {
        session = item
          ? await ctx.graph.request(`/me/drive/items/${encodeURIComponent(item.id)}/createUploadSession`, {
              method: 'POST', reason: `${kind}-upload-session`,
              headers: { 'If-Match': expectedRev },
              body: { item: { '@microsoft.graph.conflictBehavior': 'replace' } },
            })
          : await ctx.graph.request(
              `/me/drive/items/${encodeURIComponent(parentId)}:/${encodeURIComponent(name)}:/createUploadSession`,
              {
                method: 'POST', reason: `${kind}-upload-session`,
                body: { item: { '@microsoft.graph.conflictBehavior': 'fail', name } },
              },
            );
      } catch (error) {
        if (error.status === 412 || error.status === 409) throw new RevMismatch(path);
        throw error;
      }
      if (!session?.uploadUrl) throw new OneDriveError('no-upload-session', 'Microsoft did not return an upload session.');
      resumable = {
        uploadUrl: ctx.checkedUploadUrl(session.uploadUrl),
        digest,
        length: bytes.length,
        expectedRev: expectedRev ?? null,
        expiresAt: ctx.now() + ONEDRIVE_CACHE_CONTRACT.uploadSessionTtlMs,
      };
      S.uploadSessions.set(path, resumable);
    }
    S.stats.writes += 1;
    let uploaded;
    try {
      uploaded = await ctx.uploadBytes(resumable.uploadUrl, bytes, {
        initialOffset,
        onProgress: options.onUploadProgress ?? null,
        // Graph upload sessions carry If-Match only at session
        // creation; no documented Graph operation atomically
        // re-checks the destination eTag at final commit for an
        // existing OneDrive item (deferCommit's explicit commit
        // differs by account type and its If-Match is not
        // documented as a same-item commit-time comparison).
        // Safest guard within the contract: re-check the exact
        // reviewed revision (or, for a create, fresh absence)
        // immediately before a minimal final fragment, abort
        // the session and fail closed on any change, and let
        // conflictBehavior=fail reject a create that raced the
        // final instant (Graph returns 409 at commit). The
        // residual window is the final fragment only.
        beforeFinalChunk: async () => {
          const abort = async () => {
            await ctx.fetchFn(resumable.uploadUrl, { method: 'DELETE', redirect: 'error' }).catch(() => null);
            S.uploadSessions.delete(path);
            throw new RevMismatch(path);
          };
          if (!item) {
            ctx.invalidateChildren(parentId);
            const resolved = await ctx.resolveItem(path, `${kind}-upload-final-guard-index`);
            if (resolved.item) await abort();
            return;
          }
          const current = await ctx.graph.request(
            `/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`,
            { reason: `${kind}-upload-final-guard` },
          ).catch((error) => {
            if (error.status === 404) throw new RevMismatch(path);
            throw error;
          });
          if (current.eTag !== expectedRev) await abort();
        },
      });
    } catch (error) {
      if (error.code === 'rev-mismatch' || error.code === 'upload-session-gone') {
        S.uploadSessions.delete(path);
      }
      throw error;
    }
    S.uploadSessions.delete(path);
    ctx.invalidateChildren(parentId);
    return ctx.verifiedWrite(
      uploaded, bytes, text, path, parentId,
      `${kind}-write-readback-hash-absent`,
    );
  }

  return putResumableUpload;
}
