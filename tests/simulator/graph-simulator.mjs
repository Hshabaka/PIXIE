// PIXIE tests: local Microsoft Graph / OneDrive simulator.
// Browser- and Node-compatible documented-behaviour fake: app root,
// children by parent id, content by item id, upload sessions,
// eTag preconditions, conflictBehavior=fail, QuickXorHash only
// (sha256Hash is unsupported by Graph), pagination, and explicit
// fault injection. It never talks to a real account.
import { quickXorHash } from '../../data/onedrive-store.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function simulatorJsonResponse(status, payload, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

function bytesOf(body) {
  if (body == null) return new Uint8Array();
  if (typeof body === 'string') return encoder.encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return encoder.encode(String(body));
}

export function createGraphSimulator({ omitHashes = false, pageSize = 200, uploadHost = 'upload.sharepoint.com' } = {}) {
  let counter = 0;
  let changeSeq = 0;
  const tombstones = new Map(); // item id -> deleted facet entry
  const items = new Map();
  const sessions = new Map();
  const calls = [];
  const faults = [];
  const root = { id: 'approot-id', name: 'PIXIE', eTag: 'etag-root', folder: {}, parent: null, seq: 0 };
  items.set(root.id, root);

  const view = (item) => ({
    id: item.id,
    name: item.name,
    eTag: item.eTag,
    ...(item.folder ? { folder: item.folder } : {
      size: bytesOf(item.text ?? '').length,
      file: omitHashes ? {} : { hashes: {
        quickXorHash: quickXorHash(encoder.encode(item.text ?? '')),
      } },
    }),
  });
  const childrenOf = (parentId) => [...items.values()]
    .filter((item) => item.parent === parentId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const error = (status, code, message, headers) => simulatorJsonResponse(status, {
    error: { code, message, innerError: { 'request-id': `sim-${calls.length}` } },
  }, headers);

  function failNext({ method = null, includes = '', status = 503, code = 'serviceUnavailable',
    message = 'Simulated Graph failure.', headers = {}, network = false, times = 1 } = {}) {
    faults.push({ method, includes, status, code, message, headers, network, times });
  }
  function takeFault(method, url) {
    const fault = faults.find((entry) => entry.times > 0
      && (!entry.method || entry.method === method)
      && String(url).includes(entry.includes));
    if (fault) fault.times -= 1;
    return fault ?? null;
  }
  function pathOf(name, parentId) {
    const parts = [];
    let item = [...items.values()].find((entry) => entry.parent === parentId && entry.name === name);
    while (item && item.id !== root.id) {
      parts.unshift(item.name);
      item = items.get(item.parent);
    }
    return parts.join('/');
  }
  function findPath(path) {
    let parent = root.id;
    let item = root;
    for (const segment of String(path).split('/').filter(Boolean)) {
      item = childrenOf(parent).find((entry) => entry.name === segment);
      if (!item) return null;
      parent = item.id;
    }
    return item;
  }
  function seed(path, text) {
    const segments = path.split('/');
    let parent = root.id;
    for (const segment of segments.slice(0, -1)) {
      let folder = childrenOf(parent).find((entry) => entry.name === segment);
      if (!folder) {
        folder = { id: `item-${++counter}`, name: segment, eTag: `etag-${counter}`, folder: {}, parent, seq: ++changeSeq };
        items.set(folder.id, folder);
      }
      parent = folder.id;
    }
    const name = segments.at(-1);
    let item = childrenOf(parent).find((entry) => entry.name === name);
    if (!item) {
      item = { id: `item-${++counter}`, name, parent };
      items.set(item.id, item);
    }
    item.text = text;
    item.eTag = `etag-${++counter}`;
    item.seq = ++changeSeq;
    tombstones.delete(item.id);
    delete item.folder;
    return view(item);
  }
  function readPath(path) {
    const item = findPath(path);
    return item && !item.folder ? item.text ?? '' : null;
  }
  function listPaths() {
    return [...items.values()].filter((item) => item.id !== root.id)
      .map((item) => pathOf(item.name, item.parent)).sort();
  }

  const fetchFn = async (url, options = {}) => {
    const method = options.method ?? 'GET';
    calls.push({ url: String(url), method, headers: options.headers ?? {} });
    const fault = takeFault(method, url);
    if (fault) {
      if (fault.network) throw new TypeError('Failed to fetch');
      return error(fault.status, fault.code, fault.message, fault.headers);
    }
    const u = new URL(url);

    if (u.hostname === uploadHost) {
      const session = sessions.get(u.pathname);
      if (!session) return error(404, 'itemNotFound', 'Upload session not found.');
      if (method === 'GET') {
        return simulatorJsonResponse(200, { nextExpectedRanges: [`${session.received}-`] });
      }
      if (method === 'DELETE') {
        sessions.delete(u.pathname);
        return simulatorJsonResponse(204, null);
      }
      const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(options.headers?.['Content-Range'] ?? '');
      if (!range) return error(400, 'invalidRequest', 'Content-Range is required.');
      const [start, end, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
      if (start !== session.received) {
        return simulatorJsonResponse(416, { nextExpectedRanges: [`${session.received}-`] });
      }
      const chunk = bytesOf(options.body);
      const merged = new Uint8Array(session.data.length + chunk.length);
      merged.set(session.data); merged.set(chunk, session.data.length);
      session.data = merged;
      session.received = end + 1;
      if (end + 1 < total) {
        return simulatorJsonResponse(202, { nextExpectedRanges: [`${end + 1}-`] });
      }
      let item = session.itemId ? items.get(session.itemId) : null;
      if (!item) {
        item = { id: `item-${++counter}`, name: session.name, parent: session.parentId };
        items.set(item.id, item);
      }
      item.text = decoder.decode(session.data);
      item.eTag = `etag-${++counter}`;
      item.seq = ++changeSeq;
      tombstones.delete(item.id);
      delete item.folder;
      sessions.delete(u.pathname);
      return simulatorJsonResponse(201, view(item));
    }

    const path = decodeURIComponent(u.pathname);
    if (path.endsWith('/me/drive/special/approot')) return simulatorJsonResponse(200, view(root));

    let match = /\/me\/drive\/items\/([^/]+)\/delta$/.exec(path);
    if (match && method === 'GET') {
      const scope = items.get(match[1]);
      if (!scope) return error(404, 'itemNotFound', 'Item not found.');
      const inScope = (item) => {
        let parent = item.parent;
        const seen = new Set();
        while (parent && !seen.has(parent)) {
          if (parent === scope.id) return true;
          seen.add(parent);
          parent = items.get(parent)?.parent ?? tombstones.get(parent)?.parent;
        }
        return item.id === scope.id;
      };
      const top = Math.min(pageSize, Number(u.searchParams.get('$top') ?? pageSize)) || pageSize;
      const skip = Number(u.searchParams.get('$skiptoken') ?? 0);
      const token = u.searchParams.get('token');
      let all;
      let deltaToken;
      if (token === null) {
        // Initial enumeration: snapshot the change sequence on
        // the first page so changes landing during pagination
        // are delivered by the next delta call, never skipped.
        deltaToken = skip === 0 ? changeSeq : Number(u.searchParams.get('deltatoken') ?? changeSeq);
        all = [...items.values()].filter((item) => item.id !== scope.id && inScope(item))
          .sort((a, b) => a.id.localeCompare(b.id));
      } else {
        const since = Number(token);
        if (!Number.isInteger(since) || since < 0 || since > changeSeq) {
          return error(410, 'resyncRequired', 'Delta token expired; resync.');
        }
        deltaToken = skip === 0 ? changeSeq : Number(u.searchParams.get('deltatoken') ?? changeSeq);
        all = [
          ...[...items.values()].filter((item) => item.id !== scope.id
            && (item.seq ?? 0) > since && inScope(item)),
          ...[...tombstones.values()].filter((item) => item.seq > since && inScope(item)),
        ].sort((a, b) => a.seq - b.seq);
      }
      const pageItems = all.slice(skip, skip + top);
      const base = `${u.origin}${u.pathname}`;
      const links = skip + top < all.length
        ? { '@odata.nextLink': `${base}?$top=${top}&$skiptoken=${skip + top}&deltatoken=${deltaToken}${token === null ? '' : `&token=${token}`}` }
        : { '@odata.deltaLink': `${base}?token=${deltaToken}` };
      return simulatorJsonResponse(200, {
        value: pageItems.map((item) => (item.deleted
          ? { id: item.id, name: item.name, eTag: item.eTag, deleted: {}, parentReference: { id: item.parent } }
          : { ...view(item), parentReference: { id: item.parent } })),
        ...links,
      });
    }
    match = /\/me\/drive\/items\/([^/]+)\/children$/.exec(path);
    if (match && method === 'GET') {
      if (!items.has(match[1])) return error(404, 'itemNotFound', 'Item not found.');
      const skip = Number(u.searchParams.get('$skiptoken') ?? 0);
      const top = Math.min(pageSize, Number(u.searchParams.get('$top') ?? pageSize));
      const all = childrenOf(match[1]);
      const page = all.slice(skip, skip + top);
      const next = skip + top < all.length
        ? { '@odata.nextLink': `${u.origin}${u.pathname}?$top=${top}&$skiptoken=${skip + top}` }
        : {};
      return simulatorJsonResponse(200, { value: page.map(view), ...next });
    }
    if (match && method === 'POST') {
      if (!items.has(match[1])) return error(404, 'itemNotFound', 'Item not found.');
      const body = JSON.parse(options.body);
      if (childrenOf(match[1]).some((item) => item.name === body.name)) {
        return error(409, 'nameAlreadyExists', 'Name already exists.');
      }
      const item = {
        id: `item-${++counter}`, name: body.name, eTag: `etag-${counter}`,
        folder: {}, parent: match[1], seq: ++changeSeq,
      };
      items.set(item.id, item);
      return simulatorJsonResponse(201, view(item));
    }

    match = /\/me\/drive\/items\/([^/]+):\/(.+):\/content$/.exec(path);
    if (match && method === 'PUT') {
      if (u.searchParams.get('@microsoft.graph.conflictBehavior') !== 'fail') {
        return error(400, 'invalidRequest', 'conflictBehavior=fail is required.');
      }
      if (childrenOf(match[1]).some((item) => item.name === match[2])) {
        return error(409, 'nameAlreadyExists', 'Name already exists.');
      }
      const item = {
        id: `item-${++counter}`, name: match[2], parent: match[1],
        text: decoder.decode(bytesOf(options.body)), seq: ++changeSeq,
      };
      item.eTag = `etag-${++counter}`;
      items.set(item.id, item);
      return simulatorJsonResponse(201, view(item));
    }

    match = /\/me\/drive\/items\/([^/]+):\/(.+):\/createUploadSession$/.exec(path);
    if (match && method === 'POST') {
      const body = JSON.parse(options.body);
      if (childrenOf(match[1]).some((item) => item.name === match[2])) {
        return error(409, 'nameAlreadyExists', 'Name already exists.');
      }
      const id = `/session-${++counter}`;
      sessions.set(id, {
        parentId: match[1], name: body.item.name, received: 0, data: new Uint8Array(),
      });
      return simulatorJsonResponse(200, { uploadUrl: `https://${uploadHost}${id}` });
    }

    match = /\/me\/drive\/items\/([^/]+)\/createUploadSession$/.exec(path);
    if (match && method === 'POST') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers?.['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      const id = `/session-${++counter}`;
      sessions.set(id, { itemId: item.id, received: 0, data: new Uint8Array() });
      return simulatorJsonResponse(200, { uploadUrl: `https://${uploadHost}${id}` });
    }

    match = /\/me\/drive\/items\/([^/]+)\/content$/.exec(path);
    if (match && method === 'PUT') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers?.['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      item.text = decoder.decode(bytesOf(options.body));
      item.eTag = `etag-${++counter}`;
      item.seq = ++changeSeq;
      return simulatorJsonResponse(200, view(item));
    }
    if (match && method === 'GET') {
      const item = items.get(match[1]);
      if (!item || item.folder) return error(404, 'itemNotFound', 'Item not found.');
      return {
        ok: true, status: 200, statusText: '',
        headers: { get: () => null },
        json: async () => { throw new Error('not json'); },
        text: async () => item.text ?? '',
      };
    }

    match = /\/me\/drive\/items\/([^/]+)$/.exec(path);
    if (match && method === 'GET') {
      const item = items.get(match[1]);
      return item ? simulatorJsonResponse(200, view(item))
        : error(404, 'itemNotFound', 'Item not found.');
    }
    if (match && method === 'DELETE') {
      const item = items.get(match[1]);
      if (!item) return error(404, 'itemNotFound', 'Item not found.');
      if (options.headers?.['If-Match'] !== item.eTag) {
        return error(412, 'preconditionFailed', 'ETag does not match.');
      }
      items.delete(match[1]);
      tombstones.set(match[1], {
        id: item.id, name: item.name, eTag: item.eTag, parent: item.parent,
        deleted: {}, seq: ++changeSeq,
      });
      return {
        ok: true, status: 204, statusText: '', headers: { get: () => null },
        json: async () => null, text: async () => '',
      };
    }
    return error(404, 'notFound', `No simulator route for ${method} ${path}`);
  };

  return { fetchFn, calls, items, root, failNext, seed, readPath, listPaths };
}
