// PIXIE data/onedrive/write: Write orchestration: create/update guards, fast small edit, large resumable upload session.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.
// writeOnce is the decision path only: each branch it can take
// (warm sequence, create-only, small edit, resumable upload)
// lives in its own function below, in the order it is reached.
import { SIMPLE_PUT_MAX_BYTES, SELECT, ONEDRIVE_CACHE_CONTRACT, OneDriveError, pathKind, splitPath } from './paths.mjs';
import { RevMismatch } from '../provider-contract.mjs';

export function installWrite(ctx) {
  const S = ctx.state;
async function writeOnce(path, text, expectedRev, options = {}) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0) {
    throw new OneDriveError('empty-file', 'PIXIE never writes an empty file; refusing to upload zero bytes.');
  }
  const segments = splitPath(path);
  const kind = pathKind(path);
  const reason = options.reason ?? `${kind}-write-put`;

  const warm = await writeWarmSequence(path, text, bytes, expectedRev, options, reason);
  if (warm !== null) return warm;

  if (expectedRev === null && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
    const parentId = segments.length > 1
      ? await ctx.ensureFolder(segments.slice(0, -1)) : await ctx.appRoot();
    return ctx.createSmallPut(path, text, bytes, parentId, segments.at(-1), reason);
  }

  const { item, parentId, name } = await resolveWriteTarget(path, segments, expectedRev, options);
  if (item && bytes.length <= SIMPLE_PUT_MAX_BYTES) {
    return putSmallEdit(path, text, bytes, expectedRev, options, item, parentId, kind, reason);
  }
  return putResumableUpload(path, text, bytes, expectedRev, options, item, parentId, name, kind, reason);
}

// Warm sequence allocation: the persisted item id + revision
// address the conditional PUT directly, with no resolve
// listing. A stale id/revision (404/412) falls back once to
// the scoped trash index; the retry proceeds only if the
// resolved revision is still the exact expected revision.
// Returns null when this write is not the warm sequence case.
async function writeWarmSequence(path, text, bytes, expectedRev, options, reason) {
  if (!(path === 'trash/sequence.json' && expectedRev && options.knownItemId
      && bytes.length <= SIMPLE_PUT_MAX_BYTES)) return null;
  const parentId = await ctx.ensureFolder(['trash']);
  let uploaded;
  try {
    uploaded = await ctx.conditionalPut(options.knownItemId, expectedRev, bytes, reason);
  } catch (error) {
    if (![404, 412].includes(error.status)) throw error;
    S.itemCache.delete(path);
    ctx.invalidateChildren(parentId);
    const resolved = await ctx.resolveItem(path, 'operation-resolve-index');
    if (!resolved.item || resolved.item.folder || resolved.item.eTag !== expectedRev) {
      throw new RevMismatch(path);
    }
    try {
      uploaded = await ctx.conditionalPut(resolved.item.id, expectedRev, bytes, reason);
    } catch (retryError) {
      if ([404, 409, 412].includes(retryError.status)) throw new RevMismatch(path);
      throw retryError;
    }
  }
  S.stats.writes += 1;
  ctx.invalidateChildren(parentId);
  return ctx.verifiedWrite(
    uploaded, bytes, text, path, parentId,
    `${reason}-readback-hash-absent`,
  );
}

// Resolve the item a conditional write must address, and prove the
// reviewed revision is still the one that will be written. A known
// item id+revision from a recent scoped listing needs no resolve
// listing; If-Match on that exact revision is the guard, and a
// mismatch re-reviews. Other create-only writes need no resolve
// listing either: the upload session's conflictBehavior=fail is the
// existence guard, and a 409 becomes RevMismatch.
async function resolveWriteTarget(path, segments, expectedRev, options) {
  const knownEntry = expectedRev
    ? (options.knownItemId
      ? { id: options.knownItemId, rev: expectedRev, parentId: null }
      : ctx.cachedItem(path))
    : null;
  const { item, parentId, name } = expectedRev === null
    ? {
      item: null,
      parentId: segments.length > 1
        ? await ctx.ensureFolder(segments.slice(0, -1))
        : await ctx.appRoot(),
      name: segments.at(-1),
    }
    : knownEntry?.rev === expectedRev
      ? {
        item: { id: knownEntry.id, eTag: knownEntry.rev },
        parentId: knownEntry.parentId ?? S.folderIds.get(segments.slice(0, -1).join('/')) ?? null,
        name: segments.at(-1),
      }
      : await ctx.resolveItem(path);
  if ((expectedRev ?? null) === null && item) throw new RevMismatch(path);
  if ((expectedRev ?? null) !== null && (!item || item.eTag !== expectedRev)) throw new RevMismatch(path);
  return { item, parentId, name };
}

// Fast path for a small edit to an existing file: one conditional
// PUT content (If-Match on the reviewed revision) instead of
// createUploadSession + upload PUT. Hash verification is
// unchanged. Other creates keep the fail-if-exists upload
// session, and large files keep chunked resumable upload.
async function putSmallEdit(path, text, bytes, expectedRev, options, item, parentId, kind, reason) {
  let uploaded;
  try {
    uploaded = await ctx.conditionalPut(item.id, expectedRev, bytes, reason);
  } catch (error) {
    // A reviewed item id can go stale if the file was replaced.
    // Resolve once only on 404 and retry only if the scoped
    // listing still proves the exact reviewed revision; the
    // conditional PUT remains the guard. 412/409 mean the
    // revision moved and Push must re-review, never overwrite.
    if (error.status === 404 && options.knownItemId) {
      S.itemCache.delete(path);
      const resolved = await ctx.resolveItem(path);
      if (!resolved.item || resolved.item.folder || resolved.item.eTag !== expectedRev) {
        throw new RevMismatch(path);
      }
      try {
        uploaded = await ctx.conditionalPut(resolved.item.id, expectedRev, bytes, reason);
      } catch (retryError) {
        if ([404, 409, 412].includes(retryError.status)) throw new RevMismatch(path);
        throw retryError;
      }
    } else if ([404, 409, 412].includes(error.status)) {
      throw new RevMismatch(path);
    } else throw error;
  }
  S.stats.writes += 1;
  ctx.invalidateChildren(parentId);
  return ctx.verifiedWrite(
    uploaded, bytes, text, path, parentId,
    `${kind}-write-readback-hash-absent`,
  );
}

// Large upload: reuse an in-process resumable session only for
// the exact same path, byte digest/length, and expected
// revision. The preauthenticated URL is never persisted (it is
// a bearer capability); after an app restart a fresh session is
// created and conditional/revision guards still apply.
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
      // Graph upload sessions carry If-Match only at creation.
      // Re-check the reviewed revision immediately before the
      // final chunk so a concurrent writer during a long upload
      // is detected and the session aborted instead of silently
      // replaced. A writer in the final-chunk instant remains a
      // provider limitation, recorded in the plan.
      beforeFinalChunk: item ? async () => {
        const current = await ctx.graph.request(
          `/me/drive/items/${encodeURIComponent(item.id)}?${SELECT}`,
          { reason: `${kind}-upload-final-guard` },
        ).catch((error) => {
          if (error.status === 404) throw new RevMismatch(path);
          throw error;
        });
        if (current.eTag !== expectedRev) {
          await ctx.fetchFn(resumable.uploadUrl, { method: 'DELETE', redirect: 'error' }).catch(() => null);
          S.uploadSessions.delete(path);
          throw new RevMismatch(path);
        }
      } : null,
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
async function write(path, text, expectedRev, options = {}) {
  return ctx.withLayoutRecovery(() => ctx.writeOnce(path, text, expectedRev, options));
}
  Object.assign(ctx, { writeOnce, write });
}
