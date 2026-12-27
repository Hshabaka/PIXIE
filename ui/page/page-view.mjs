// PIXIE ui/page: the read view of the focused page. It shows the
// meta line (tag chips, date and status icons), the page text, and
// the lines under the page. The edit controls live in their own
// panel; this file only shows what the page holds.
import { createRowMeta } from '../outline/row-meta.mjs';
import { renderPageChildren } from './page-children.mjs';

export function renderPageView({ meta, body, children }, {
  page, row, rows, onOpen,
}) {
  meta.replaceChildren(createRowMeta(row ?? page));
  const text = (page.lines ?? []).join(' ').trim();
  body.textContent = text;
  body.hidden = !text;
  renderPageChildren(children, rows, { focusedId: page.id, onOpen });
}
