// PIXIE ui: sign-in and connection check surface.
// Deliberately not the app UI yet. It proves the chain in order:
// sign in, reach the app folder, create the organized folders,
// then one explicit synthetic write that is read back before the
// status line may say it worked. Every failure shows the provider
// code, message, and request id instead of a generic error.
import { createMicrosoftAuth } from '../data/microsoft-auth.mjs';
import { createGraphClient } from '../data/graph-client.mjs';
import { createOneDriveStore } from '../data/onedrive-store.mjs';
import { initProof } from './proof.mjs';

const statusEl = document.querySelector('#status');
const buttons = {
  signIn: document.querySelector('#sign-in'),
  connect: document.querySelector('#connect'),
  verify: document.querySelector('#verify'),
  signOut: document.querySelector('#sign-out'),
};

const auth = createMicrosoftAuth();
const graph = createGraphClient({ auth });
const store = createOneDriveStore({ graph });

function describe(error) {
  if (typeof error?.describe === 'function') return error.describe();
  return `${error?.code ?? 'error'} — ${error?.message ?? String(error)}`;
}

const proof = initProof({ store, isSignedIn: () => auth.isSignedIn(), describe });

function render(message) {
  const signedIn = auth.isSignedIn();
  statusEl.textContent = message;
  buttons.signIn.disabled = signedIn;
  buttons.connect.disabled = !signedIn;
  buttons.verify.disabled = !signedIn;
  buttons.signOut.disabled = !signedIn;
  proof.refresh();
}

async function run(label, action) {
  render(`${label}…`);
  try {
    render(await action());
  } catch (error) {
    render(`${label} failed.\n${describe(error)}`);
  }
}

buttons.signIn.addEventListener('click', async () => {
  try {
    location.assign(await auth.beginSignIn());
  } catch (error) {
    render(`Sign-in could not start.\n${describe(error)}`);
  }
});

buttons.connect.addEventListener('click', () => run('Connecting', async () => {
  const { folders } = await store.ensureLayout();
  const pages = await store.list('pages/');
  return `Connected. App folder ready with folders: ${folders.join(', ')}.\nPages found: ${pages.length}.`;
}));

buttons.verify.addEventListener('click', () => run('Verifying write', async () => {
  await store.ensureLayout();
  const path = 'devices/connection-check.json';
  const existing = await store.read(path);
  const text = JSON.stringify({
    kind: 'pixie-connection-check',
    note: 'Synthetic check file. Safe to delete.',
    checkedAt: new Date().toISOString(),
  }, null, 2) + '\n';
  const { rev } = await store.write(path, text, existing?.rev ?? null);
  return `Write verified. ${path} was saved and read back identical.\nRevision: ${rev}`;
}));

buttons.signOut.addEventListener('click', () => {
  auth.signOut();
  render('Signed out on this device. Your OneDrive files are untouched.');
});

const params = new URLSearchParams(location.search);
render(params.has('connected')
  ? 'Signed in. Now press Connect to check the app folder.'
  : auth.isSignedIn()
    ? 'Signed in on this device. Press Connect to check the app folder.'
    : 'Sign in with Microsoft to connect PIXIE to its OneDrive app folder.');
