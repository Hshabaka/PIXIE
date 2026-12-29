// PIXIE data/dropbox/listing: the Dropbox folder and listing half of the store - metadata, layout creation, and the three listing shapes the app uses.
// Extracted from dropbox-store.mjs. The RPC helper, the write queue and the
// retry are passed in, so this file owns only the listing rules.
import { DROPBOX_FOLDERS, dropboxPath } from './paths.mjs';

export function createListing({ rpc, serializeWrite, withWriteRetry }) {
  async function metadata(path) {
    const result = await rpc('files/get_metadata', { path: dropboxPath(path), include_deleted: false });
    return result?.['.tag'] === 'file' ? result : null;
  }
  async function folderExists(folder) {
    const result = await rpc('files/get_metadata', { path: `/${folder}`, include_deleted: false });
    return result?.['.tag'] === 'folder';
  }
  async function createFolderUnlocked(folder) {
    return withWriteRetry(async () => {
      try {
        await rpc('files/create_folder_v2', { path: `/${folder}`, autorename: false });
      } catch (error) {
        // Already there is success only when it is really a folder;
        // a file squatting on the folder name is an explicit error.
        if (String(error.reason ?? '').startsWith('path/conflict') && await folderExists(folder)) return;
        throw error;
      }
    });
  }
  async function createFolder(folder) {
    return serializeWrite(() => createFolderUnlocked(folder));
  }
  async function ensureLayout() {
    // One root listing (app-folder root is "") and create only the
    // missing folders: warm mirrors pay one read, not eight writes.
    const page = await rpc('files/list_folder', {
      path: '', recursive: false, include_deleted: false, limit: 2000,
    });
    const present = new Set((page?.entries ?? [])
      .filter((entry) => entry['.tag'] === 'folder')
      .map((entry) => entry.name));
    for (const folder of DROPBOX_FOLDERS) {
      if (!present.has(folder)) await createFolder(folder);
    }
    return { folders: [...DROPBOX_FOLDERS] };
  }
  async function listEntries(prefix) {
    const clean = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    const entries = [];
    let page = await rpc('files/list_folder', {
      path: dropboxPath(clean), recursive: false, include_deleted: false, limit: 2000,
    });
    if (!page) return [];
    while (page) {
      for (const entry of page.entries ?? []) {
        if (entry['.tag'] !== 'file') continue;
        entries.push({
          path: `${clean}/${entry.name}`, rev: entry.rev ?? null, id: entry.id ?? null,
          ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
        });
      }
      if (!page.has_more) break;
      page = await rpc('files/list_folder/continue', { cursor: page.cursor });
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
  async function list(prefix) {
    return (await listEntries(prefix)).map((entry) => entry.path);
  }
  return {
    metadata, folderExists, createFolder, createFolderUnlocked, ensureLayout,
    listEntries, list,
  };
}
