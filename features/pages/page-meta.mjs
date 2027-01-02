// PIXIE features/pages/page-meta: the quiet second line under a page name.
// The folder it lives in and how long ago it was edited, in the words the
// owner reads on screen. Pure: the caller passes the pages and the clock.
import { pageTitle } from './page-library.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function dayStart(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function editedLabel(iso, nowMs = Date.now()) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return null;
  const delta = Math.max(0, nowMs - at);
  if (delta < MINUTE) return 'edited just now';
  if (delta < HOUR) {
    const minutes = Math.round(delta / MINUTE);
    return `edited ${minutes}m ago`;
  }
  const days = Math.round((dayStart(nowMs) - dayStart(at)) / DAY);
  if (days <= 0) {
    const hours = Math.round(delta / HOUR);
    return `edited ${hours}h ago`;
  }
  if (days === 1) return 'edited yesterday';
  if (days < 7) return `edited ${days}d ago`;
  return `edited ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export function pageMeta({ page, pages, nowMs = Date.now() } = {}) {
  const folder = page?.parentId
    ? (pages ?? []).find((entry) => entry.id === page.parentId && !entry.deleted)
    : null;
  const parts = [folder ? pageTitle(folder) : 'Home'];
  const edited = editedLabel(page?.editedAt, nowMs);
  if (edited) parts.push(edited);
  return parts.join(' · ');
}
