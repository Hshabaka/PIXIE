// PIXIE tests: Dropbox API simulator reflecting the real contract.
// App-folder access is chrooted: the app root is list path "" and
// every file/folder path is app-folder-relative with a leading
// slash (never /Apps/<name>/...). RPC calls use JSON bodies on
// api.dropboxapi.com; upload/download use the content host with
// ASCII JSON in Dropbox-API-Arg and raw bytes in the body.
// Endpoint errors are 409 JSON {error_summary,error,user_message};
// malformed calls are 400 plaintext; namespace write contention is
// 429 too_many_write_operations with Retry-After. Concurrent
// state-modifying calls contend here exactly as Dropbox documents,
// so a client that parallelizes mirror writes fails this simulator.
const FOLDERS = ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files'];

function response(status, body, { json = true, headers = {} } = {}) {
  const text = json ? JSON.stringify(body) : String(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headers[name.toLowerCase()] ?? null,
    },
    json: async () => JSON.parse(text),
    text: async () => text,
  };
}
function errorResponse(status, summary, error, userMessage = null) {
  return response(status, {
    error_summary: summary,
    error,
    ...(userMessage ? { user_message: { text: userMessage, locale: 'en' } } : {}),
  }, { headers: { 'x-dropbox-request-id': 'sim-request-id' } });
}
function pathError(kind, detail = '') {
  const summary = `path/${kind}${detail ? `/${detail}` : ''}/...`;
  return errorResponse(409, summary, {
    '.tag': 'path',
    reason: { '.tag': kind, ...(detail ? { conflict: { '.tag': detail } } : {}) },
  });
}

export function createDropboxSimulator({ token = 'simulator-token', writeDelayMs = 5 } = {}) {
  const folders = new Set(); // app-folder-relative, no leading slash
  const files = new Map(); // '/pages/a.json' -> {text, rev, id}
  const calls = [];
  let counter = 0;
  let activeWrites = 0;
  let failNextUpload = null;

  const meta = (path, entry) => ({
    '.tag': 'file',
    name: path.split('/').at(-1),
    path_lower: path.toLowerCase(),
    path_display: path,
    id: entry.id,
    rev: entry.rev,
    size: new TextEncoder().encode(entry.text).length,
  });
  const folderMeta = (path) => ({
    '.tag': 'folder',
    name: path.split('/').at(-1),
    path_lower: path.toLowerCase(),
    path_display: path,
    id: `id:folder-${path}`,
  });

  async function writeGate(fn) {
    if (activeWrites > 0) {
      return response(429, {
        error_summary: 'too_many_write_operations/...',
        error: { reason: { '.tag': 'too_many_write_operations' }, retry_after: 0 },
      }, { headers: { 'retry-after': '0', 'x-dropbox-request-id': 'sim-request-id' } });
    }
    activeWrites += 1;
    try {
      await new Promise((resolve) => setTimeout(resolve, writeDelayMs));
      return await fn();
    } finally {
      activeWrites -= 1;
    }
  }

  function parseArg(options) {
    const raw = options.headers?.['Dropbox-API-Arg'];
    if (!raw || /[^\x00-\x7f]/.test(raw)) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }
  function validPath(path) {
    return typeof path === 'string' && path.startsWith('/') && !path.endsWith('/')
      && FOLDERS.includes(path.split('/')[1]);
  }

  async function fetchFn(url, options = {}) {
    const parsed = new URL(url);
    const route = parsed.pathname.replace('/2/', '');
    calls.push({ host: parsed.hostname, route, method: options.method ?? 'GET' });
    if (options.headers?.Authorization !== `Bearer ${token}`) {
      return errorResponse(401, 'invalid_access_token/...', { '.tag': 'invalid_access_token' });
    }

    if (parsed.hostname === 'content.dropboxapi.com') {
      const arg = parseArg(options);
      if (!arg || !validPath(arg.path)) {
        return response(400, 'Error in call to API function "files/upload": HTTP header "Dropbox-API-Arg": path is malformed',
          { json: false, headers: { 'x-dropbox-request-id': 'sim-request-id' } });
      }
      if (route === 'files/download') {
        const entry = files.get(arg.path);
        if (!entry) return pathError('not_found');
        return response(200, entry.text, { json: false });
      }
      if (route === 'files/upload') {
        return writeGate(async () => {
          if (failNextUpload) {
            const failure = failNextUpload;
            failNextUpload = null;
            if (failure.commit) {
              const rev = `rev-${++counter}`;
              files.set(arg.path, {
                text: new TextDecoder().decode(options.body), rev, id: `id:file-${counter}`,
              });
            }
            return failure.response;
          }
          const parent = arg.path.split('/').slice(1, -1).join('/');
          if (parent && !folders.has(parent)) return pathError('not_found');
          const existing = files.get(arg.path);
          const text = new TextDecoder().decode(options.body);
          const mode = arg.mode;
          if (mode === 'add' && existing && (arg.strict_conflict || existing.text !== text)) {
            return pathError('conflict', 'file');
          }
          if (mode?.['.tag'] === 'update' && existing?.rev !== mode.update) {
            return pathError('conflict', 'file');
          }
          if (mode !== 'add' && mode?.['.tag'] !== 'update' && mode !== 'overwrite') {
            return response(400, 'Error in call to API function "files/upload": mode is malformed', { json: false });
          }
          if (existing && existing.text === text && !arg.strict_conflict) {
            return response(200, meta(arg.path, existing));
          }
          const rev = `rev-${++counter}`;
          const entry = { text, rev, id: existing?.id ?? `id:file-${counter}` };
          files.set(arg.path, entry);
          return response(200, meta(arg.path, entry));
        });
      }
      return response(400, `Unknown API function: "${route}"`, { json: false });
    }

    if (parsed.hostname !== 'api.dropboxapi.com') {
      return response(400, 'Unknown host', { json: false });
    }
    let body;
    try { body = JSON.parse(options.body ?? '{}'); } catch {
      return response(400, 'Error in call to API function: request body is not valid JSON', { json: false });
    }
    if (route === 'files/create_folder_v2') {
      return writeGate(async () => {
        if (!validPath(body.path)) return pathError('malformed_path');
        const name = body.path.slice(1);
        if (folders.has(name)) return pathError('conflict', 'folder');
        if (files.has(body.path)) return pathError('conflict', 'file');
        // Dropbox creates missing intermediate folders in one call.
        const parts = name.split('/');
        for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join('/'));
        return response(200, { metadata: folderMeta(body.path) });
      });
    }
    if (route === 'files/get_metadata') {
      if (!validPath(body.path)) return pathError('malformed_path');
      const entry = files.get(body.path);
      if (entry) return response(200, meta(body.path, entry));
      if (folders.has(body.path.slice(1))) return response(200, folderMeta(body.path));
      return pathError('not_found');
    }
    if (route === 'files/list_folder' || route === 'files/list_folder/continue') {
      const path = route.endsWith('continue') ? body.cursor : body.path;
      if (path !== '' && !validPath(path)) return pathError('malformed_path');
      if (path !== '' && !folders.has(path.slice(1))) return pathError('not_found');
      const prefix = path === '' ? '/' : `${path}/`;
      const entries = [];
      for (const folder of folders) {
        const folderPath = `/${folder}`;
        if (folderPath.startsWith(prefix) && (body.recursive || !folderPath.slice(prefix.length).includes('/'))) {
          entries.push(folderMeta(folderPath));
        }
      }
      for (const [filePath, entry] of files) {
        if (filePath.startsWith(prefix) && (body.recursive || !filePath.slice(prefix.length).includes('/'))) {
          entries.push(meta(filePath, entry));
        }
      }
      entries.sort((a, b) => a.path_lower.localeCompare(b.path_lower));
      return response(200, { entries, cursor: path, has_more: false });
    }
    if (route === 'files/delete_v2') {
      return writeGate(async () => {
        const entry = files.get(body.path);
        if (!entry) return errorResponse(409, 'path_lookup/not_found/...', { '.tag': 'path_lookup' });
        if (body.parent_rev && entry.rev !== body.parent_rev) {
          return errorResponse(409, 'path_lookup/conflict/...', { '.tag': 'path_lookup' });
        }
        files.delete(body.path);
        return response(200, { metadata: meta(body.path, entry) });
      });
    }
    return response(400, `Unknown API function: "${route}"`, { json: false });
  }

  return {
    fetchFn,
    calls,
    seed(path, text) {
      const parent = path.split('/').slice(0, -1).join('/');
      if (parent) folders.add(parent);
      const rev = `rev-${++counter}`;
      files.set(`/${path}`, { text, rev, id: `id:file-${counter}` });
      return rev;
    },
    failNextUploadWith(simResponse, { commit = false } = {}) {
      failNextUpload = { response: simResponse, commit };
    },
    listPaths: () => [...files.keys()].map((path) => path.slice(1)).sort(),
    readPath: (path) => files.get(`/${path}`)?.text ?? null,
    folders: () => [...folders].sort(),
  };
}
export { response as dropboxSimResponse, errorResponse as dropboxSimError };
