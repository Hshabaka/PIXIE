// PIXIE ui/home/page-view: the opened page. A clean writing surface: the
// page name, the day it was created under it, its tags under the name, and
// an empty body that grows as it is typed into. Rendering only; the page
// and the tag names come from ui/app.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function createdLabel(iso) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const date = new Date(at);
  return `Created ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function renderPageView(container, { page, tags }) {
  if (!container) return;
  const title = container.querySelector('#page-title');
  const created = container.querySelector('#page-created');
  const tagRow = container.querySelector('#page-tags');
  const body = container.querySelector('#page-body');
  title.textContent = page.title || 'Untitled page';
  created.textContent = createdLabel(page.date ?? page.editedAt);
  created.hidden = !created.textContent;
  tagRow.replaceChildren(...(tags ?? []).map((tag) => {
    const chip = document.createElement('span');
    chip.className = 'page-tag';
    chip.textContent = `#${String(tag.name).replace(/^#/, '')}`;
    if (tag.color) chip.dataset.tagColor = tag.color;
    return chip;
  }));
  tagRow.hidden = !(tags ?? []).length;
  const lines = (page.lines ?? []).filter((line, index) => !(index === 0 && line.trim() === String(page.title ?? '').trim()));
  if (document.activeElement !== body) body.textContent = lines.join('\n');
}
