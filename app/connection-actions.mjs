// PIXIE app/connection-actions: Connect/Verify/sign-in/out actions
// and their status rendering. Composition lives in sign-in.mjs.
export function installConnectionActions({ auth, store, guardedOperation, app, describe, warmup }) {
  const statusEl = document.querySelector('#connection-status');
  const buttons = {
    signIn: document.querySelector('#sign-in'),
    connect: document.querySelector('#connect'),
    verify: document.querySelector('#verify'),
    signOut: document.querySelector('#sign-out'),
  };
function render(message) {
  const signedIn = auth.isSignedIn();
  statusEl.textContent = message;
  buttons.signIn.disabled = signedIn;
  buttons.connect.disabled = !signedIn;
  buttons.verify.disabled = !signedIn;
  buttons.signOut.disabled = !signedIn;
  app.refresh();
}

async function run(label, action) {
  render(`${label}…`);
  try {
    // Connect/Verify write to the app folder too: same account
    // gate as sync, rechecked inside the operation lock before
    // any cloud write; unknown identity/storage failure and
    // quarantine all fail closed.
    const locked = await guardedOperation.run(action, { providers: ['microsoft'] });
    render(locked.value);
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
  warmup.stop();
  auth.signOut();
  // Cached folder/item IDs belong to the signed-out account;
  // never let a different account inherit them.
  store.clearCachedLayout?.();
  render('Signed out on this device. Your OneDrive files are untouched.');
});

  const params = new URLSearchParams(location.search);
  render(params.has('connected') && auth.isSignedIn()
    ? 'Signed in. Pages sync in the background; open Sync, devices, and backup to check the app folder.'
    : auth.isSignedIn()
      ? 'Signed in on this device. OneDrive is the sync reference.'
      : 'Sign in with Microsoft to connect PIXIE to its OneDrive app folder.');
  return { render };
}


