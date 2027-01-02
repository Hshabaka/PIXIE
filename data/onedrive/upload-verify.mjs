// PIXIE data/onedrive/upload-verify: proving an upload really landed - the local digest, Microsoft's returned hashes, and the read-back fallback when no hash comes back.
// Extracted from upload.mjs. ctx, S and the helpers they use are passed in.
import { OneDriveError, quickXorHash } from './paths.mjs';

// ctx-contract: requires=cacheItem,graph,readOnce,verifiedByHash install-requires=- provides=-
export function createUploadVerify({ ctx, S }) {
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

  return { bytesDigest, verifiedByHash, verifiedWrite };
}
