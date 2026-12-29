// PIXIE data/dropbox/errors: the error type and the request bound every
// Dropbox call shares. Kept apart from the store so the store file holds
// only the provider contract.
export class DropboxError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.code = code || 'dropbox-error';
    this.status = status;
    // A timeout may succeed on a later whole-mirror retry; the
    // conditional write/delete guards make that retry safe.
    this.retryable = code === 'timeout';
  }
}

// Every Dropbox request (token wait, fetch, and body read) is
// bounded: a hung connection must fail visibly instead of
// wedging the serialized write queue and the mirror behind it.
// Thirty seconds matches the OneDrive chunk-upload bound and
// leaves room for single-shot snapshot uploads.
export const DROPBOX_TIMEOUT_MS = 30_000;
