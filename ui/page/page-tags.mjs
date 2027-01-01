// PIXIE shell/page-tags: the page's tags, changed from the page itself. His note
// of 31 Dec: tapping Tag in the page's rail used to put the page away and show
// the picture's card; the tags belong to the page, so they are changed here, in a
// sheet that stands over the page and leaves it where it is.
//
// It writes one field of one page and nothing else: the picture is redrawn from
// the page afterwards, the same way every other edit is.
import { COPY } from '../copy.mjs';
import { createTagMenu } from '../tags/tag-menu.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';

export function openTagSheet(ctx, id) {
  const page = ctx.state.pages.find((one) => one.id === id && !one.deleted);
  if (!page) return;
  const chosen = new Set(page.tags ?? []);
  const menu = createTagMenu(ctx.state.tags, chosen, (tagId) => {
    if (chosen.has(tagId)) chosen.delete(tagId); else chosen.add(tagId);
  });
  ctx.openSheet({
    // The card is headed by the page the tags belong to, then the word Tags: a
    // menu says what it is a menu of (his note of 1 Jan).
    kicker: pageTitle(page),
    title: COPY.shell.tags.title,
    label: COPY.shell.tags.label(pageTitle(page)),
    fields: [menu],
    onSave: (close) => {
      // The tags are one field of one page, and every write goes the same way:
      // through the app's own page write, so the change is saved and synced.
      ctx.setPageTags(id, [...chosen]);
      close();
      ctx.refreshPage?.(id);
      ctx.note(COPY.shell.tags.saved);
    },
  });
}
