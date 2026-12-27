// PIXIE data/onedrive/upload: Resumable upload URL/status/bytes and hash-or-readback write verification.
// Installed by onedrive-store.mjs on the shared ctx and S (the
// one mutable store state object). Cross-module calls go through
// ctx; conditional-write and verification guards are unchanged.
import { CHUNK_BYTES, OneDriveError, quickXorHash } from './paths.mjs';


export function installUpload(ctx) {
  const S = ctx.state;
function checkedUploadUrl(uploadUrl) {
  let url;
  try { url = new URL(uploadUrl); } catch {
    throw new OneDriveError('bad-upload-url', 'Microsoft returned an unreadable upload address.');
  }
  const host = url.hostname.toLowerCase();
  // Graph returns a preauthenticated session on Microsoft storage:
  // SharePoint-family hosts for personal OneDrive, 1drv hosts, or
  // the exact personal-content host. No bearer token is sent to
  // this URL and redirects are refused below.
  const allowedHost = host === 'graph.microsoft.com'
    || host === 'my.microsoftpersonalcontent.com'
    || host.endsWith('.sharepoint.com') || host.endsWith('.1drv.com');
  if (url.protocol !== 'https:' || url.username || url.password || url.hash
    || (url.port && url.port !== '443') || !allowedHost) {
    throw new OneDriveError('bad-upload-url', 'Refused an unsafe upload address from Microsoft.');
  }
  return url.toString();
}

async function uploadStatus(uploadUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await ctx.fetchFn(uploadUrl, { method: 'GET', redirect: 'error', signal: controller.signal });
    if (response.status === 404) return { gone: true, offset: null };
    const payload = await response.json().catch(() => null);
    const ranges = payload?.nextExpectedRanges ?? [];
    if (!ranges.length) return { gone: false, offset: null, complete: true };
    const offset = Number(String(ranges[0]).split('-')[0]);
    return { gone: false, offset: Number.isFinite(offset) ? offset : null };
  } catch {
    return { gone: false, offset: null };
  } finally { clearTimeout(timer); }
}
async function uploadBytes(uploadUrl, bytes, {
  initialOffset = 0, onProgress = null, beforeFinalChunk = null,
} = {}) {
  let offset = Math.min(Math.max(0, initialOffset), bytes.length);
  let failures = 0;
  let finalItem = null;
  let finalGuardDone = false;
  const progress = () => {
    try { onProgress?.({ uploaded: offset, total: bytes.length }); } catch { /* observer only */ }
  };
  progress();
  while (offset < bytes.length) {
    const end = Math.min(offset + CHUNK_BYTES, bytes.length);
    if (end === bytes.length && beforeFinalChunk && !finalGuardDone) {
      finalGuardDone = true;
      await beforeFinalChunk();
    }
    let response;
    try {
      // Chunk uploads are resumable by range, so a bounded
      // timeout plus the session-status resume below is safe;
      // a hung chunk can no longer stall sync unbounded.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        response = await ctx.fetchFn(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Length': String(end - offset),
            'Content-Range': `bytes ${offset}-${end - 1}/${bytes.length}`,
          },
          body: bytes.slice(offset, end),
          redirect: 'error',
          signal: controller.signal,
        });
      } finally { clearTimeout(timer); }
    } catch (error) {
      response = null;
      failures += 1;
      if (failures > 3) {
        throw new OneDriveError('upload-network', `Upload stopped: ${error.message}`);
      }
    }
    if (response?.status === 202) {
      const payload = await response.json().catch(() => null);
      const next = Number(String(payload?.nextExpectedRanges?.[0] ?? '').split('-')[0]);
      offset = Number.isFinite(next) && next > offset ? next : end;
      failures = 0;
      progress();
      continue;
    }
    if (response && (response.status === 200 || response.status === 201)) {
      finalItem = await response.json().catch(() => null);
      offset = end;
      progress();
      continue;
    }
    if (response) failures += 1;
    if (failures > 3) {
      throw new OneDriveError('upload-failed', `Upload failed with HTTP ${response?.status ?? 'network error'}.`);
    }
    const retryAfter = Number(response?.headers?.get?.('retry-after'));
    await ctx.sleep(Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, 30_000) : 1000 * failures);
    // Ask the session which ranges it already holds, then resume.
    // A lost final-chunk response can mean the item already
    // landed: session gone/complete returns null and the caller
    // verifies exact stored bytes by read-back before success.
    const status = await ctx.uploadStatus(uploadUrl);
    if (status.complete || (status.gone && end === bytes.length)) {
      offset = bytes.length;
      progress();
      break;
    }
    if (status.gone) {
      throw new OneDriveError('upload-session-gone', 'Upload session expired before completion; retry creates a new session.');
    }
    if (Number.isFinite(status.offset) && status.offset >= 0
        && status.offset < bytes.length) {
      offset = status.offset;
      progress();
    }
  }
  return finalItem;
}
async function bytesDigest(bytes) {
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return `quickxor:${quickXorHash(bytes)}`;
}


async function verifiedByHash(uploaded, bytes) {
  const hashes = uploaded?.file?.hashes ?? {};
  // QuickXorHash is the only hash Microsoft guarantees for both
  // OneDrive home and work/school. sha256Hash is documented as
  // unsupported and must not be the verification plan (the old
  // code waited for it, so every live write paid a read-back).
  if (hashes.quickXorHash) {
    if (quickXorHash(bytes) !== hashes.quickXorHash) {
      throw new OneDriveError('write-unverified', 'Uploaded bytes do not match the QuickXorHash Microsoft returned. Not reported as synced.');
    }
    return 'quickxorhash';
  }
  if (hashes.sha1Hash && globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', bytes));
    const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    let binary = '';
    for (const byte of digest) binary += String.fromCharCode(byte);
    if (hex !== String(hashes.sha1Hash).toLowerCase() && btoa(binary) !== hashes.sha1Hash) {
      throw new OneDriveError('write-unverified', 'Uploaded bytes do not match the SHA-1 hash Microsoft returned. Not reported as synced.');
    }
    return 'sha1hash';
  }
  return null;
}

async function verifiedWrite(uploaded, bytes, text, path, parentId, readbackReason) {
  const verification = uploaded?.id && uploaded?.eTag
    ? await ctx.verifiedByHash(uploaded, bytes) : null;
  if (verification) {
    ctx.cacheItem(path, { id: uploaded.id, parentId, rev: uploaded.eTag });
    return { rev: uploaded.eTag, id: uploaded.id, verification };
  }
  if (uploaded?.id && uploaded?.eTag) {
    // Named fallback invariant: stored-byte verification when
    // Graph returns no usable hash. This extra request is paid
    // only in that case, never on the normal warm path.
    S.stats.contentReads += 1;
    const content = await ctx.graph.request(
      `/me/drive/items/${encodeURIComponent(uploaded.id)}/content`,
      { raw: true, reason: readbackReason },
    );
    if (content.text !== text) {
      throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
    }
    ctx.cacheItem(path, { id: uploaded.id, parentId, rev: uploaded.eTag });
    return { rev: uploaded.eTag, id: uploaded.id, verification: 'read-back-hash-absent' };
  }
  const saved = await ctx.readOnce(path);
  if (!saved || saved.text !== text) {
    throw new OneDriveError('write-unverified', `${path} was uploaded but reading it back did not match. Not reported as synced.`);
  }
  return { rev: saved.rev, id: saved.id ?? null, verification: 'read-back' };
}
  Object.assign(ctx, { checkedUploadUrl, uploadStatus, uploadBytes, bytesDigest, verifiedByHash, verifiedWrite });
}
