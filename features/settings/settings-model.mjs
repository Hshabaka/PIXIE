// PIXIE features/settings: structured User/Login/Settings foundation.
// One persisted model is the source of truth for device identity,
// sync behaviour, and mirror behaviour. Connection state is derived
// from the providers at render time; secrets never enter settings.
import { SETTINGS_SCHEMA } from '../../core/schema-registry.mjs';

export { SETTINGS_SCHEMA };
export const DEFAULT_SETTINGS = Object.freeze({
  schema: SETTINGS_SCHEMA,
  deviceName: '',
  autoSync: true,
  syncDebounceSeconds: 2,
  syncDebounceExplicit: false,
  mirrorAfterSync: true,
});

export function normalizeSettings(raw = {}) {
  const debounce = Number(raw.syncDebounceSeconds);
  const explicit = raw.syncDebounceExplicit === true;
  // Schema 1 persisted the old 30s default even when the user had
  // never chosen it. Migrate that stale default once to the fast
  // 2s default; a delay explicitly chosen in Settings (schema 2
  // marker) is preserved exactly, including 30s.
  const migratedStaleDefault = Number(raw.schema ?? 1) < SETTINGS_SCHEMA
    && debounce === 30 && !explicit;
  return {
    schema: SETTINGS_SCHEMA,
    deviceName: typeof raw.deviceName === 'string' ? raw.deviceName.slice(0, 80) : '',
    autoSync: raw.autoSync !== false,
    syncDebounceSeconds: migratedStaleDefault
      ? DEFAULT_SETTINGS.syncDebounceSeconds
      : [1, 2, 5, 15, 30].includes(debounce) ? debounce : DEFAULT_SETTINGS.syncDebounceSeconds,
    syncDebounceExplicit: explicit,
    mirrorAfterSync: raw.mirrorAfterSync !== false,
  };
}

export function settingsSections(state = {}) {
  return [
    {
      id: 'account',
      title: 'Account',
      summary: state.microsoftSignedIn ? 'Microsoft signed in' : 'Microsoft not signed in',
    },
    {
      id: 'device',
      title: 'Device',
      summary: `${state.deviceName || 'Unnamed device'} · ${state.deviceActive === false ? 'deactivated' : 'active'} · applied op ${state.appliedOp ?? 0}`,
    },
    {
      id: 'onedrive',
      title: 'OneDrive',
      summary: state.microsoftSignedIn
        ? 'Single sync reference · app folder only · scoped delta sync'
        : 'Connect Microsoft to reach the app folder',
    },
    {
      id: 'dropbox',
      title: 'Dropbox backup',
      summary: !state.dropboxConfigured
        ? 'Setup required · one-way mirror only'
        : state.dropboxSignedIn ? 'Connected · one-way mirror only' : 'Not connected · one-way mirror only',
    },
    {
      id: 'tags',
      title: 'Tags',
      summary: state.tagSummary || 'Tag definitions refresh on demand only',
    },
    {
      id: 'sync',
      title: 'Sync',
      summary: state.autoSync
        ? `Auto sync on · ${state.syncDebounceSeconds ?? 2}s after edit`
        : 'Auto sync off · manual Sync now',
    },
    {
      id: 'diagnostics',
      title: 'Diagnostics',
      summary: state.lastSyncSummary || 'No sync measured yet',
    },
  ];
}
