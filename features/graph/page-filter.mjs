// PIXIE features/graph/page-filter: the questions the filter panel asks, as values
// The questions the filter panel can ask the whole picture, as plain values.
//
// His note of 1 Jan: one panel of drop lists - a hashtag, whether a page is a
// task, whether it is done, whether it carries any hashtag at all, and when it is
// or whether it has a time - and the picture shows only the pages that answer
// every question that was asked. An empty field asks nothing.
export function emptyPageFilter() {
  return { tag: '', kind: '', state: '', hashtag: '', time: '', from: '', to: '' };
}

export function hasPageFilter(filter) {
  if (!filter) return false;
  return Object.values(filter).some((value) => Boolean(value));
}

// The month a page was made, as the month picker writes it: a date's first seven
// characters, or nothing when the page carries no date.
function monthOf(page) {
  return String(page?.date ?? '').slice(0, 7);
}

export function matchesPageFilter(page, filter, taskIds = new Set()) {
  if (!filter) return true;
  const tags = page?.tags ?? [];
  if (filter.tag && !tags.includes(filter.tag)) return false;
  const isTask = tags.some((id) => taskIds.has(id));
  if (filter.kind === 'task' && !isTask) return false;
  if (filter.kind === 'note' && isTask) return false;
  if (filter.state === 'done' && page?.taskDone !== true) return false;
  if (filter.state === 'open' && page?.taskDone === true) return false;
  if (filter.hashtag === 'has' && !tags.length) return false;
  if (filter.hashtag === 'none' && tags.length) return false;
  if (filter.time === 'has' && !page?.date) return false;
  if (filter.time === 'none' && page?.date) return false;
  const month = monthOf(page);
  if (filter.from && (!month || month < filter.from)) return false;
  if (filter.to && (!month || month > filter.to)) return false;
  return true;
}

export function filterPages(pages, filter, taskIds = new Set()) {
  if (!hasPageFilter(filter)) return pages;
  return (pages ?? []).filter((page) => matchesPageFilter(page, filter, taskIds));
}
