// PIXIE ui: Microsoft redirect landing.
// Exchanges the single-use code, then returns to the sign-in
// surface. The query (code/state) is scrubbed from the address
// bar and history before the exchange, and failures show a fixed
// local message: provider/URL error text is never echoed under
// PIXIE branding, where a crafted link could phish with it.
import { createMicrosoftAuth } from '../data/microsoft-auth.mjs';
// Meta CSP cannot set frame-ancestors on this host; refuse to
// initialize inside a frame so clicks cannot be overlaid.
if (window.top !== window.self) {
  document.body.textContent = 'PIXIE cannot run inside a frame. Open it directly.';
  throw new Error('framed');
}

const statusEl = document.querySelector('#status');
const landingUrl = location.href;
history.replaceState(null, '', location.pathname);

try {
  await createMicrosoftAuth().handleRedirect(landingUrl);
  location.replace('./index.html?connected=1');
} catch (error) {
  const code = /^[a-z0-9_-]+$/i.test(error?.code ?? '') ? error.code : 'error';
  statusEl.textContent =
    `Sign-in failed (${code}).\nGo back to PIXIE and start sign-in again.`;
}
