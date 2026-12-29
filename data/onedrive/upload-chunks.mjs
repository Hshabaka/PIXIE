// PIXIE data/onedrive/upload-chunks: the chunk loop itself - the progress callback, the final-chunk guard, the bounded per-chunk timeout, and the resume through the session status.
// Extracted from upload.mjs. ctx is passed in, so the fetch, the sleep and the
// status probe are read live at call time.
import { CHUNK_BYTES, OneDriveError } from './paths.mjs';

export function createUploadBytes({ ctx }) {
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

  return uploadBytes;
}
