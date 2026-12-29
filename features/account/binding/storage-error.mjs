// PIXIE features/account/binding/storage-error: the one error a binding
// storage failure raises, so callers can tell it from an account change.
export function storageError() {
  const error = new Error(
    'Account binding could not be read or saved on this device. '
    + 'Sync and mirror stay paused until local storage works again; '
    + 'nothing was uploaded or erased.',
  );
  error.code = 'account-binding-storage-failed';
  return error;
}
