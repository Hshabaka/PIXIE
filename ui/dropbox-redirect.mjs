// PIXIE ui: Dropbox redirect landing for the backup mirror.
// Query is scrubbed before the exchange; failures show a fixed
// local message, never URL-supplied error text.
import { createDropboxAuth } from '../data/dropbox-auth.mjs';

const status = document.querySelector('#status');
const landingUrl = location.href;
history.replaceState(null, '', location.pathname);
createDropboxAuth().handleRedirect(landingUrl)
  .then(() => { location.replace('./?dropbox=connected'); })
  .catch((error) => {
    const code = /^[a-z0-9_-]+$/i.test(error?.code ?? '') ? error.code : 'error';
    status.textContent = `Dropbox connection failed (${code}). Go back to PIXIE and start again.`;
  });
