// PIXIE data/dropbox/paths: the app-folder path contract. Only the known
// PIXIE folders are addressable, whatever scope the Dropbox app holds.
import { DropboxError } from './errors.mjs';

export const DROPBOX_FOLDERS = ['pages', 'tags', 'media', 'records', 'devices', 'trash', 'backups', 'cloud-files'];

export function dropboxPath(path) {
  // Same organized-folder allowlist as OneDrive: even if the
  // registered Dropbox app were ever full-access instead of
  // App-folder, the mirror can only address known PIXIE folders.
  if (typeof path !== 'string' || !path || path.startsWith('/')
    || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) {
    throw new DropboxError('bad-path', 'Invalid PIXIE path.');
  }
  const segments = path.split('/');
  if (!DROPBOX_FOLDERS.includes(segments[0])) {
    throw new DropboxError('bad-path', 'Invalid PIXIE path.');
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new DropboxError('bad-path', 'Invalid PIXIE path.');
    }
  }
  return `/${path}`;
}

export function apiArg(value) {
  // Dropbox-API-Arg must be ASCII JSON on one line; escape every
  // non-ASCII code unit as \uXXXX exactly as Dropbox documents.
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
