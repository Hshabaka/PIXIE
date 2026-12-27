// PIXIE features: account binding for device-local state.
// Local pages, mirror revision pairs, and device identity belong
// to the account that created them. When a different Microsoft or
// Dropbox account appears on this browser profile, that provider's
// old state is quarantined independently: nothing uploads,
// mirrors, or is erased for that provider until the user
// explicitly chooses to continue with the new account (erasing
// the old local state) or return to the previous one. A Microsoft
// quarantine never clears or hides a Dropbox quarantine and vice
// versa. Unknown identity and binding-storage failure both fail
// closed: an operation that cannot prove which account it would
// write to, or cannot durably record the binding, does not run.
export const ACCOUNT_BINDING_KEY = 'pixie.account-binding.v1';
export const ACCOUNT_PROVIDERS = Object.freeze(['microsoft', 'dropbox']);

function cleanId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 300
    ? value : null;
}

function isPlainQuarantines(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanQuarantine(provider, raw) {
  if (!raw || typeof raw !== 'object' || !cleanId(raw.seenId)) return null;
  return {
    provider,
    boundId: cleanId(raw.boundId),
    seenId: cleanId(raw.seenId),
    at: typeof raw.at === 'string' ? raw.at : null,
  };
}

export function normalizeAccountBinding(raw) {
  const binding = {
    microsoft: null,
    dropbox: null,
    quarantines: { microsoft: null, dropbox: null },
    // Legacy single-quarantine mirror, kept in the normalized
    // shape so older shells reading this blob still see a
    // quarantine (the first one) instead of none.
    quarantine: null,
  };
  if (!raw || typeof raw !== 'object') return binding;
  for (const provider of ACCOUNT_PROVIDERS) {
    binding[provider] = cleanId(raw[provider]);
    binding.quarantines[provider] = cleanQuarantine(
      provider, raw.quarantines?.[provider],
    );
  }
  // Upgrade path: the previous shape stored one quarantine.
  // Only read it when the per-provider shape is absent; in the
  // new shape `quarantine` is a derived mirror and re-reading it
  // would resurrect a quarantine that was just cleared.
  const legacy = isPlainQuarantines(raw.quarantines) ? null : raw.quarantine;
  if (legacy && ACCOUNT_PROVIDERS.includes(legacy.provider)
    && !binding.quarantines[legacy.provider]) {
    binding.quarantines[legacy.provider] = cleanQuarantine(
      legacy.provider, legacy,
    );
  }
  binding.quarantine = binding.quarantines.microsoft
    ?? binding.quarantines.dropbox;
  return binding;
}

function storageError() {
  const error = new Error(
    'Account binding could not be read or saved on this device. '
    + 'Sync and mirror stay paused until local storage works again; '
    + 'nothing was uploaded or erased.',
  );
  error.code = 'account-binding-storage-failed';
  return error;
}

export function createAccountBinding({
  storage = (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(),
  now = () => new Date().toISOString(),
} = {}) {
  // Returns { binding, ok }. ok=false means the stored binding is
  // unreadable (storage unavailable or corrupt): callers must
  // fail closed rather than treat it as "no account bound yet",
  // which would silently bind old local state to a new account.
  function load() {
    if (!storage) return { binding: normalizeAccountBinding(null), ok: false };
    try {
      const raw = storage.getItem(ACCOUNT_BINDING_KEY);
      if (raw === null || raw === undefined) {
        return { binding: normalizeAccountBinding(null), ok: true };
      }
      return { binding: normalizeAccountBinding(JSON.parse(raw)), ok: true };
    } catch {
      return { binding: normalizeAccountBinding(null), ok: false };
    }
  }
  function save(binding) {
    const normalized = normalizeAccountBinding(binding);
    if (!storage) return false;
    try {
      storage.setItem(ACCOUNT_BINDING_KEY, JSON.stringify(normalized));
      return true;
    } catch {
      return false;
    }
  }
  return {
    state: () => load().binding,
    storageOk: () => load().ok,
    // Prove the binding can be durably rewritten before a
    // destructive resolution step (erasing local state).
    probeStorage: () => { const { binding, ok } = load(); return ok && save(binding); },
    boundId: (provider) => load().binding[provider] ?? null,
    // First quarantine (Microsoft first) for callers that resolve
    // one choice at a time; quarantines() lists every provider.
    quarantine: () => load().binding.quarantine,
    quarantineFor: (provider) => load().binding.quarantines[provider] ?? null,
    quarantines: () => ACCOUNT_PROVIDERS
      .map((provider) => load().binding.quarantines[provider])
      .filter(Boolean),
    // First identity seen binds the existing local state (the
    // upgrade path for state created before binding existed).
    // A different identity quarantines that provider only; it
    // never rebinds silently and never disturbs the other
    // provider's binding or quarantine.
    observe(provider, accountId) {
      const id = cleanId(accountId);
      if (!ACCOUNT_PROVIDERS.includes(provider) || !id) {
        return { status: 'unknown', provider };
      }
      const { binding, ok } = load();
      if (!ok) return { status: 'storage-failed', provider };
      const finish = (status) => {
        if (!save(binding)) {
          // A quarantine that could not be persisted still blocks
          // this operation; a bind/ok that could not be persisted
          // must not be reported as proven.
          return status === 'quarantined'
            ? { status, provider, accountId: id, boundId: binding[provider], storageFailed: true }
            : { status: 'storage-failed', provider };
        }
        return { status, provider, accountId: id, boundId: binding[provider] };
      };
      if (!binding[provider]) {
        binding[provider] = id;
        binding.quarantines[provider] = null;
        return finish('bound');
      }
      if (binding[provider] === id) {
        // The bound account is back; only its own quarantine lifts.
        const hadQuarantine = Boolean(binding.quarantines[provider]);
        binding.quarantines[provider] = null;
        return hadQuarantine ? finish('ok') : { status: 'ok', provider, accountId: id };
      }
      binding.quarantines[provider] = {
        provider, boundId: binding[provider], seenId: id, at: now(),
      };
      return finish('quarantined');
    },
    // Explicit choice: continue with the new account. The caller
    // erases the old local state; binding moves only here. Throws
    // on storage failure so the caller can stop before treating
    // the switch as done.
    continueWithNewAccount(provider, accountId) {
      const id = cleanId(accountId);
      if (!ACCOUNT_PROVIDERS.includes(provider) || !id) {
        const error = new Error('The new account identity is unknown; nothing was changed.');
        error.code = 'account-identity-unknown';
        throw error;
      }
      const { binding, ok } = load();
      if (!ok) throw storageError();
      binding[provider] = id;
      binding.quarantines[provider] = null;
      if (!save(binding)) throw storageError();
      return normalizeAccountBinding(binding);
    },
    // Explicit choice: return to the previous account. Binding
    // and local state stay exactly as they were; only this
    // provider's quarantine clears.
    returnToPreviousAccount(provider) {
      const { binding, ok } = load();
      if (!ok) throw storageError();
      if (ACCOUNT_PROVIDERS.includes(provider)) {
        binding.quarantines[provider] = null;
      }
      if (!save(binding)) throw storageError();
      return normalizeAccountBinding(binding);
    },
    clearProvider(provider) {
      const { binding, ok } = load();
      if (!ok) throw storageError();
      if (ACCOUNT_PROVIDERS.includes(provider)) {
        binding[provider] = null;
        binding.quarantines[provider] = null;
      }
      if (!save(binding)) throw storageError();
      return normalizeAccountBinding(binding);
    },
  };
}

// Account gate: proves the signed-in identity for each provider
// an operation will touch and throws a coded, user-visible error
// unless every provider is bound/ok. Unknown identity, storage
// failure, and quarantine all fail closed. The gate itself holds
// no lock; callers run it inside the operation lock (see
// createGuardedOperationRunner) so the proof cannot go stale
// while waiting for another tab's operation to finish.
export function createAccountGate({ binding, authForProvider } = {}) {
  if (!binding?.observe) throw new Error('account gate requires an account binding');
  async function ensureAccount(provider) {
    const auth = authForProvider?.(provider) ?? null;
    const accountId = auth?.verifyAccountId
      ? await auth.verifyAccountId()
      : null;
    const result = binding.observe(provider, accountId);
    if (result.status === 'ok' || result.status === 'bound') return result;
    const label = provider === 'dropbox' ? 'Dropbox' : 'Microsoft';
    const error = new Error(result.status === 'quarantined'
      ? (provider === 'dropbox'
        ? 'A different Dropbox account is connected. The mirror is paused and local state is quarantined until you choose.'
        : 'A different Microsoft account is signed in. Sync is paused and local state is quarantined until you choose.')
      : result.status === 'storage-failed'
        ? 'Account binding could not be read or saved on this device. Sync and mirror stay paused until local storage works again; nothing was uploaded or erased.'
        : `The signed-in ${label} account identity could not be verified. Sync and mirror stay paused; nothing was uploaded or erased.`);
    error.code = result.status === 'quarantined'
      ? 'account-quarantined'
      : result.status === 'storage-failed'
        ? 'account-binding-storage-failed'
        : 'account-identity-unknown';
    error.provider = provider;
    throw error;
  }
  async function ensureAccounts(providers = ['microsoft']) {
    for (const provider of providers) await ensureAccount(provider);
  }
  return { ensureAccount, ensureAccounts };
}
