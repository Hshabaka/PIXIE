// PIXIE features/pages: the UI-facing rule for tag field values.
// One facade over core: the drawer reads its groups here and writes
// every value here, so the mapping that keeps a row date and its
// date field together lives in one place (core/page-values.mjs) and
// the UI never reaches into core itself.
import { applyFieldValue, pageDrivingDate, pageFieldGroups } from '../../core/page-values.mjs';

export function pageFieldGroupsFor(page, tags) {
  if (!page) return [];
  return pageFieldGroups(page, tags);
}

// A field value is an ordinary page edit: the caller saves the
// returned page exactly like a title or text change, so there is no
// second sync path and no extra request.
export function withFieldValue(page, tags, input) {
  return applyFieldValue(page, tags, input);
}

// True when a tag's date field owns the page date, so the page's own
// date control must stay out of the way: one writer per date.
export function tagOwnsPageDate(page, tags) {
  return Boolean(pageDrivingDate(page, tags));
}

export function fieldValueCount(page) {
  return Object.values(page?.values ?? {})
    .reduce((sum, group) => sum + Object.keys(group ?? {}).length, 0);
}
