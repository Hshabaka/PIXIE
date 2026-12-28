// PIXIE app/connection-actions: the Microsoft sign-in / sign-out action
// and its status line in Settings > Account. One button reads the live
// session, so there is never a second control to find. Composition
// lives in sign-in.mjs.
export function installConnectionActions({ auth, store, app, describe, warmup }) {
  const statusEl = document.querySelector('#account-status');
  const accountButton = document.querySelector('#sign-in');
function render(message) {
  const signedIn = auth.isSignedIn();
  statusEl.textContent = message;
  accountButton.disabled = false;
  accountButton.textContent = signedIn ? 'Log out' : 'Log in';
  accountButton.setAttribute('aria-label',
    signedIn ? 'Log out of Microsoft' : 'Log in with Microsoft');
  app.refresh();
}

accountButton.addEventListener('click', async () => {
  if (auth.isSignedIn()) {
    warmup.stop();
    auth.signOut();
    // Cached folder/item IDs belong to the signed-out account;
    // never let a different account inherit them.
    store.clearCachedLayout?.();
    render('Signed out on this device. Your OneDrive files are untouched.');
    return;
  }
  try {
    location.assign(await auth.beginSignIn());
  } catch (error) {
    render(`Sign-in could not start.\n${describe(error)}`);
  }
});

  const params = new URLSearchParams(location.search);
  render(params.has('connected') && auth.isSignedIn()
    ? 'Signed in. Your lines sync in the background.'
    : auth.isSignedIn()
      ? 'Signed in · session renews automatically'
      : 'Not signed in · local edits save on this device');
  return { render };
}
