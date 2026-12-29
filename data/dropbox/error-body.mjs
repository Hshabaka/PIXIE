// PIXIE data/dropbox/error-body: reading a Dropbox failure the way the
// service really sends it (409 JSON, 400 plaintext, 429 either), so the
// surfaced reason is never blank and never invented.
function tagHierarchy(error) {
  const tags = [];
  let node = error;
  while (node && typeof node === 'object') {
    if (typeof node['.tag'] === 'string' && node['.tag']) tags.push(node['.tag']);
    node = node.reason ?? node.conflict ?? node.path_lookup ?? null;
  }
  return tags.join('/');
}

export async function parseError(response) {
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = JSON.parse(text); } catch { payload = null; }
  const summary = typeof payload?.error_summary === 'string'
    ? payload.error_summary.replace(/\.+$/, '').trim() : '';
  const hierarchy = tagHierarchy(payload?.error);
  const userMessage = typeof payload?.user_message?.text === 'string'
    ? payload.user_message.text.trim() : '';
  const plain = payload ? '' : text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const reason = summary || hierarchy || userMessage || plain.slice(0, 300)
    || `http-${response.status}`;
  const requestId = response.headers?.get?.('x-dropbox-request-id');
  return {
    reason,
    code: reason.split('/')[0] || `http-${response.status}`,
    detail: `${reason} (HTTP ${response.status}${requestId ? `, request ${requestId}` : ''})`,
    retryAfter: Number(response.headers?.get?.('retry-after')),
  };
}
