// PIXIE data/onedrive/upload: the chunked upload itself - the loop that sends bytes, its progress and its final-chunk guard.
// The upload address and its status live in upload-url, the write proof in
// upload-verify. Installed on the shared ctx and S.
import { OneDriveError } from './paths.mjs';
import { createUploadBytes } from './upload-chunks.mjs';
import { createUploadVerify } from './upload-verify.mjs';


// ctx-contract: requires=fetchFn,state install-requires=state provides=bytesDigest,checkedUploadUrl,uploadBytes,uploadStatus,verifiedByHash,verifiedWrite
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

  const uploadBytes = createUploadBytes({ ctx });

  const { bytesDigest, verifiedByHash, verifiedWrite } = createUploadVerify({ ctx, S });

  Object.assign(ctx, { checkedUploadUrl, uploadStatus, uploadBytes, bytesDigest, verifiedByHash, verifiedWrite });
}
