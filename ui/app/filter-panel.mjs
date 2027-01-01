// PIXIE ui/app/filter-panel: the filter drop lists
// The filter panel: the drop lists that ask the whole picture a question.
//
// His note of 1 Jan: the filter icon stands beside the search, after the divider,
// and opens a panel of drop lists - a hashtag, whether a page is a task, whether
// it is done, whether it carries any hashtag at all, and when it is or whether it
// has a time, with a pair of months for the pages made between them. Every list
// starts at "Any", and the picture shows only the pages that answer every list
// that was moved off it.
import { COPY } from '../copy.mjs';
import { emptyPageFilter } from '../../features/graph/page-filter.mjs';

// One row of the panel: what it asks, and the list of answers.
function field(label, options, value, onPick) {
  const row = document.createElement('label');
  row.className = 'graph-frow';
  const name = document.createElement('span');
  name.className = 'graph-frow-name';
  name.textContent = label;
  const select = document.createElement('select');
  select.className = 'graph-fselect';
  select.setAttribute('aria-label', label);
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement('option');
    option.value = optionValue;
    option.textContent = optionLabel;
    select.append(option);
  }
  select.value = value ?? '';
  select.addEventListener('change', () => onPick(select.value));
  row.append(name, select);
  return row;
}

export function createFilterPanel({ getTags, getPages, getFilter, onChange }) {
  const words = COPY.shell.filter.panel;
  const panel = document.createElement('div');
  panel.className = 'graph-fpanel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', words.label);

  const head = document.createElement('div');
  head.className = 'graph-fpanel-head';
  const title = document.createElement('span');
  title.textContent = words.title;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'graph-fpanel-clear';
  clear.textContent = words.clear;
  head.append(title, clear);
  const body = document.createElement('div');
  body.className = 'graph-fpanel-body';
  const foot = document.createElement('p');
  foot.className = 'graph-fpanel-foot';
  panel.append(head, body, foot);

  const apply = (patch) => {
    onChange({ ...getFilter(), ...patch });
    sync();
  };

  function months() {
    const seen = new Set();
    for (const page of getPages() ?? []) {
      const month = String(page?.date ?? '').slice(0, 7);
      if (month) seen.add(month);
    }
    return [...seen].sort();
  }

  function sync() {
    const filter = getFilter();
    body.replaceChildren();
    body.append(field(words.tag, [
      ['', words.any],
      ...(getTags() ?? []).map((tag) => [tag.id, `# ${String(tag.name ?? '').trim()}`]),
    ], filter.tag, (value) => apply({ tag: value })));
    body.append(field(words.kind, [
      ['', words.any], ['task', words.task], ['note', words.note],
    ], filter.kind, (value) => apply({ kind: value })));
    body.append(field(words.state, [
      ['', words.any], ['done', words.done], ['open', words.open],
    ], filter.state, (value) => apply({ state: value })));
    body.append(field(words.hashtag, [
      ['', words.any], ['has', words.has], ['none', words.none],
    ], filter.hashtag, (value) => apply({ hashtag: value })));
    body.append(field(words.time, [
      ['', words.any], ['has', words.withTime], ['none', words.noTime],
    ], filter.time, (value) => apply({ time: value })));
    const monthOptions = [['', words.any], ...months().map((month) => [month, month])];
    const between = document.createElement('div');
    between.className = 'graph-frow is-between';
    const label = document.createElement('span');
    label.className = 'graph-frow-name';
    label.textContent = words.between;
    between.append(
      label,
      field('', monthOptions, filter.from, (value) => apply({ from: value })),
      field('', monthOptions, filter.to, (value) => apply({ to: value })),
    );
    body.append(between);
    clear.disabled = !Object.values(filter ?? {}).some(Boolean);
    foot.textContent = words.foot;
  }

  clear.addEventListener('click', () => { onChange(emptyPageFilter()); sync(); });

  return {
    element: panel,
    sync,
    open() { sync(); panel.hidden = false; },
    close() { panel.hidden = true; },
    get open_() { return !panel.hidden; },
  };
}
