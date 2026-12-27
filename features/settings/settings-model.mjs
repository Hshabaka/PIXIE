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
  weeklySnapshot: true,
  cleanupAfterSnapshot: true,
  snapshotRetention: true,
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
    weeklySnapshot: raw.weeklySnapshot !== false,
    cleanupAfterSnapshot: raw.cleanupAfterSnapshot !== false,
    snapshotRetention: raw.snapshotRetention !== false,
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
      id: 'deleted',
      title: 'Deleted pages',
      summary: state.deletedSummary || 'Restore or finally delete deleted pages',
    },
    {
      id: 'sync',
      title: 'Sync',
      summary: state.autoSync
        ? `Auto sync on · ${state.syncDebounceSeconds ?? 2}s after edit`
        : 'Auto sync off · manual Sync now',
    },
    {
      id: 'automation',
      title: 'Automation',
      summary: state.automationSummary || (state.weeklySnapshot === false
        ? 'Weekly snapshot off'
        : 'Friday 09:00 snapshot · guarded cleanup · retention'),
    },
    {
      id: 'diagnostics',
      title: 'Diagnostics',
      summary: state.lastSyncSummary || 'No sync measured yet',
    },
  ];
}

// Weekly automation schedule: Friday 09:00 device-local time.
// Catch-up is exact: the most recent scheduled instant at or
// before `now` is due until that instant is recorded handled;
// the next instant is the following Friday 09:00 local. Local
// calendar arithmetic keeps 09:00 across daylight-saving shifts.
export function weeklySnapshotSchedule(now = new Date()) {
  const at = now instanceof Date ? new Date(now) : new Date(now);
  const fridayNine = (base) => {
    const date = new Date(base);
    date.setHours(9, 0, 0, 0);
    return date;
  };
  let due = fridayNine(at);
  due.setDate(due.getDate() + ((5 - due.getDay() + 7) % 7));
  if (due.getTime() > at.getTime()) due.setDate(due.getDate() - 7);
  const next = new Date(due);
  next.setDate(next.getDate() + 7);
  return { dueAt: due, nextAt: next };
}

export function automationDue({
  now = new Date(), handledFor = null, handledRecordedAt = null,
} = {}) {
  const { dueAt, nextAt } = weeklySnapshotSchedule(now);
  const handledMs = handledFor ? Date.parse(handledFor) : Number.NaN;
  const recordedMs = handledRecordedAt
    ? Date.parse(handledRecordedAt) : Number.NaN;
  // A handled marker only covers the week it belongs to: the
  // window [dueAt, nextAt), recorded no earlier than that week
  // began. A future marker (clock moved, a snapshot dated ahead,
  // state merged from a tab with a fast clock) must not suppress
  // this week or the week it points at; the run itself skips
  // creating a duplicate snapshot when one already landed inside
  // this week's window. Legacy markers without a recorded-at
  // still count for their own week.
  const handledThisWeek = Number.isFinite(handledMs)
    && handledMs >= dueAt.getTime() && handledMs < nextAt.getTime()
    && (!Number.isFinite(recordedMs) || recordedMs >= dueAt.getTime());
  return {
    due: !handledThisWeek,
    dueAt: dueAt.toISOString(),
    nextAt: nextAt.toISOString(),
  };
}

// Idle retry cadence for a due-but-unhandled automation run
// (blocked cleanup, failed attempt, offline, signed out). The
// tab must wake itself when the throttle expires instead of
// waiting for the next focus/online/open event.
export const AUTOMATION_RETRY_MS = 5 * 60 * 1000;
export const AUTOMATION_CATCHUP_MS = 5_000;

export function automationTimerDelay({
  now = Date.now(),
  handledFor = null,
  handledRecordedAt = null,
  lastAttemptAt = 0,
  queued = false,
} = {}) {
  if (queued) return null; // the queued run schedules on settle
  const { due, nextAt } = automationDue({ now: new Date(now), handledFor, handledRecordedAt });
  if (!due) {
    return Math.min(
      Math.max(1_000, Date.parse(nextAt) - now), 2_147_000_000,
    );
  }
  const throttleRemaining = lastAttemptAt
    ? lastAttemptAt + AUTOMATION_RETRY_MS - now
    : 0;
  return throttleRemaining > 0
    ? Math.max(1_000, throttleRemaining)
    : AUTOMATION_CATCHUP_MS;
}
