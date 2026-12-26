// PIXIE ui: Microsoft redirect landing.
// Exchanges the single-use code, then returns to the sign-in
// surface. A failure stays on this page with the exact provider
// error instead of disappearing into a generic message.
import { createMicrosoftAuth } from '../data/microsoft-auth.mjs';

const statusEl = document.querySelector('#status');

try {
  await createMicrosoftAuth().handleRedirect(location.href);
  location.replace('./index.html?connected=1');
} catch (error) {
  statusEl.textContent =
    `Sign-in failed.\n${error?.code ?? 'error'} — ${error?.message ?? String(error)}\n` +
    'Go back to PIXIE and start sign-in again.';
}
