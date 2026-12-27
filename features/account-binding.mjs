// PIXIE features: account binding for device-local state.
// Local pages, mirror revision pairs, and device identity belong
// to the account that created them. When a different Microsoft or
// Dropbox account appears on this browser profile, the old state
// is quarantined: nothing uploads, mirrors, or is erased until
// the user explicitly chooses to continue with the new account
// (erasing the old local state) or return to the previous one.
export const ACCOUNT_BINDING_KEY = 'pixie.account-binding.v1';
const PROVIDERS = ['microsoft', 'dropbox'];

function cleanId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 300
    ? value : null;
}

export function normalizeAccountBinding(raw) {
  const binding = { microsoft: null, dropbox: null, quarantine: null };
  if (!raw || typeof raw !== 'object') return binding;
  for (const provider of PROVIDERS) binding[provider] = cleanId(raw[provider]);
  const q = raw.quarantine;
  if (q && PROVIDERS.includes(q.provider) && cleanId(q.seenId)) {
    binding.quarantine = {
      provider: q.provider,
      boundId: cleanId(q.boundId),
      seenId: cleanId(q.seenId),
      at: typeof q.at === 'string' ? q.at : null,
    };
  }
  return binding;
}

export function createAccountBinding({
  storage = (() => { try { return globalThis.localStorage ?? null; } catch { return null; } })(),
  now = () => new Date().toISOString(),
} = {}) {
  function load() {
    try { return normalizeAccountBinding(JSON.parse(storage?.getItem(ACCOUNT_BINDING_KEY) ?? 'null')); }
    catch { return normalizeAccountBinding(null); }
  }
  function save(binding) {
    try { storage?.setItem(ACCOUNT_BINDING_KEY, JSON.stringify(binding)); } catch { /* gate still holds in memory via caller */ }
    return binding;
  }
  return {
    state: load,
    boundId: (provider) => load()[provider],
    quarantine: () => load().quarantine,
    // First identity seen binds the existing local state (the
    // upgrade path for state created before binding existed).
    // A different identity quarantines; it never rebinds silently.
    observe(provider, accountId) {
      const id = cleanId(accountId);
      if (!id) return { status: 'unknown', provider };
      const binding = load();
      if (binding.quarantine?.provider === provider
        && binding.quarantine.seenId !== id && binding[provider] === id) {
        // The previous account is back; quarantine lifts.
        binding.quarantine = null;
        save(binding);
        return { status: 'ok', provider, accountId: id };
      }
      if (!binding[provider]) {
        binding[provider] = id;
        if (binding.quarantine?.provider === provider) binding.quarantine = null;
        save(binding);
        return { status: 'bound', provider, accountId: id };
      }
      if (binding[provider] === id) {
        if (binding.quarantine?.provider === provider) {
          binding.quarantine = null;
          save(binding);
        }
        return { status: 'ok', provider, accountId: id };
      }
      binding.quarantine = {
        provider, boundId: binding[provider], seenId: id, at: now(),
      };
      save(binding);
      return { status: 'quarantined', provider, accountId: id, boundId: binding[provider] };
    },
    // Explicit choice: continue with the new account. The caller
    // erases the old local state; binding moves only here.
    continueWithNewAccount(provider, accountId) {
      const binding = load();
      binding[provider] = cleanId(accountId);
      if (binding.quarantine?.provider === provider) binding.quarantine = null;
      return save(binding);
    },
    // Explicit choice: return to the previous account. Binding
    // and local state stay exactly as they were.
    returnToPreviousAccount(provider) {
      const binding = load();
      if (binding.quarantine?.provider === provider) binding.quarantine = null;
      return save(binding);
    },
    clearProvider(provider) {
      const binding = load();
      binding[provider] = null;
      if (binding.quarantine?.provider === provider) binding.quarantine = null;
      return save(binding);
    },
  };
}
