// PIXIE ui/app/settings/automation-status: the one line that says when the weekly snapshot runs and how the last run went.
// Extracted from settings-render.mjs. It is a pure function of the state
// it is handed, so the wording can be read without the DOM.
import { automationDue } from '../../../features/settings/settings-model.mjs';

export function automationStatusText({ live, state, settings }) {
  if (live) return live;
  const { due, dueAt, nextAt } = automationDue({
    handledFor: state.handledFor,
    handledRecordedAt: state.handledRecordedAt,
  });
  const schedule = settings.weeklySnapshot
    ? due
      ? `Due since ${new Date(dueAt).toLocaleString()}; runs on open, online, and after sync.`
      : `Next run: ${new Date(nextAt).toLocaleString()}.`
    : 'Weekly snapshot is off.';
  const last = state.lastStatus
    ? ` Last run${state.lastRunAt ? ` ${new Date(state.lastRunAt).toLocaleString()}` : ''}: ${state.lastStatus}`
    : '';
  return `${schedule}${last}`;
}
