// PIXIE app: Dropbox redirect landing for the backup mirror.
// Query is scrubbed before the exchange; failures show a fixed
// local message, never URL-supplied error text.
import { assertNotFramed } from './frame-guard.mjs';
import { handleDropboxRedirect } from './registry.mjs';
// Meta CSP cannot set frame-ancestors on this host; refuse to
// initialize inside a frame so clicks cannot be overlaid.
assertNotFramed();

const status = document.querySelector('#status');
const landingUrl = location.href;
history.replaceState(null, '', location.pathname);
handleDropboxRedirect(landingUrl)
  .then(() => { location.replace('./?dropbox=connected'); })
  .catch((error) => {
    const code = /^[a-z0-9_-]+$/i.test(error?.code ?? '') ? error.code : 'error';
    status.textContent = `Dropbox connection failed (${code}). Go back to PIXIE and start again.`;
  });
