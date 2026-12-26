// PIXIE ui: Dropbox redirect landing for the backup mirror.
import { createDropboxAuth } from '../data/dropbox-auth.mjs';

const status = document.querySelector('#status');
createDropboxAuth().handleRedirect(location.href)
  .then(() => { location.replace('./?dropbox=connected'); })
  .catch((error) => {
    status.textContent = `Dropbox connection failed. ${error?.code ?? 'error'} — ${error?.message ?? String(error)}`;
  });
