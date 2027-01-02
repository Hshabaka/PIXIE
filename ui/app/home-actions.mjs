// PIXIE ui/app/home-actions: the Home input row. A typed line becomes a page;
// renaming rewrites that page's first line. Deletion goes through the normal
// page delete path so the line lands in Settings > Deleted pages.
import { createLinePage, lineFromText, pageWithBodyText } from '../../features/pages/home-lines.mjs';
import { createPicker } from '../settings/picker.mjs';

export function installHomeActions(ctx) {
  const { el, session, isSignedIn } = ctx;
  const S = ctx.state;
function nextOrder() {
  return session.listLocal()
    .filter((page) => page && !page.deleted)
    .reduce((max, page) => Math.max(max, page.order ?? 0), 0) + 1;
}
function addLine(text) {
  const page = createLinePage({
    id: `page-${globalThis.crypto.randomUUID()}`,
    text,
    order: nextOrder(),
  });
  if (!page) return false;
  session.setLocal(page);
  S.selectedId = page.id;
  // A typed page always lands in the Home list, whatever scope is open.
  S.nav.scope = { kind: 'home', id: null };
  S.nav.mode = 'notes';
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
  return true;
}
function renameLine(id, text) {
  const spec = lineFromText(text);
  const page = session.getLocal(id);
  if (!page || !spec) { ctx.render(); return; }
  const rest = (page.lines ?? []).slice(1);
  session.setLocal({ ...page, title: spec.title, lines: [spec.title, ...rest] });
  S.selectedId = id;
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
}
// A line carries one tag at a time, chosen from the definitions this
// device knows. The picker is one component, moved under the line that
// opened it, so Home never builds a list per row.
// Which line the open list belongs to. The list reports a close before a
// choice, so the id is held here rather than read from the state the close
// has already cleared.
let openLineId = null;
const tagPicker = createPicker({
  id: 'line-tag-picker',
  label: 'Tag this line',
  columns: 1,
  onSelect: (value) => setLineTag(openLineId, value || null),
  // A dismissed list closes the row with it, so the next tap on the tag
  // icon opens the list again instead of closing a stale row.
  onClose: () => {
    openLineId = null;
    if (S.tagPickerLineId === null) return;
    S.tagPickerLineId = null;
    ctx.render();
  },
});
function tagItems(assignedId) {
  const items = [{ value: '', label: 'No tag' }];
  for (const tag of session.listTags()) {
    if (tag.deleted) continue;
    items.push({
      value: tag.id,
      icon: tag.icon || null,
      label: `${tag.name} · ${tag.assignedCount} ${tag.assignedCount === 1 ? 'page' : 'pages'}`,
    });
  }
  tagPicker.setItems(items, assignedId ?? '');
  return items;
}
function toggleLineTag(id) {
  if (S.tagPickerLineId === id) {
    S.tagPickerLineId = null;
    openLineId = null;
    ctx.render();
    return;
  }
  const page = session.getLocal(id);
  S.tagPickerLineId = id;
  openLineId = id;
  tagItems((page?.tags ?? [])[0] ?? null);
  ctx.render();
}
function setLineTag(id, tagId) {
  const page = id ? session.getLocal(id) : null;
  S.tagPickerLineId = null;
  if (!page) { ctx.render(); return; }
  // The assignment is an ordinary page write, exactly like a rename.
  session.setLocal({ ...page, tags: tagId ? [tagId] : [] });
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
}
// Typing in the opened page saves on every input, without a render
// that would move the caret. Persist first, then the normal autosync.
el['page-body']?.addEventListener('input', () => {
  const page = S.openPageId ? session.getLocal(S.openPageId) : null;
  if (!page || page.deleted) return;
  const body = el['page-body'];
  session.setLocal(pageWithBodyText(page, body.innerText ?? body.textContent ?? ''));
  ctx.persist();
  if (isSignedIn()) ctx.scheduleAutoSync();
});
el['home-input']?.addEventListener('submit', (event) => {
  event.preventDefault();
  const field = el['home-new-line'];
  if (field && addLine(field.value)) field.value = '';
});
  ctx.lineTagPicker = tagPicker;
  Object.assign(ctx, { renameLine, toggleLineTag });
}
