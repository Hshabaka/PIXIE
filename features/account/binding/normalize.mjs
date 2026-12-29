// PIXIE features/account/binding/normalize: the stored binding shape. It
// upgrades the older single-quarantine shape without resurrecting a
// quarantine that was just cleared.
import { ACCOUNT_PROVIDERS } from './constants.mjs';

export function cleanId(value) {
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
