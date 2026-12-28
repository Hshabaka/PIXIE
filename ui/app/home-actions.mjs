// PIXIE ui/app/home-actions: the Home input row. A typed line becomes a page;
// renaming rewrites that page's first line. Deletion goes through the normal
// page delete path so the line lands in Settings > Deleted pages.
import { createLinePage, lineFromText } from '../../features/pages/home-lines.mjs';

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
el['home-input']?.addEventListener('submit', (event) => {
  event.preventDefault();
  const field = el['home-new-line'];
  if (field && addLine(field.value)) field.value = '';
});
  Object.assign(ctx, { addLine, renameLine });
}
