// PIXIE ui/app/home-actions: the Home input row. A typed line becomes a page;
// renaming rewrites that page's first line. Deletion goes through the normal
// page delete path so the line lands in Settings > Deleted pages.
import {
  createLinePage, lineFromText, pageBodyText, pageWithBodyText,
} from '../../features/pages/home-lines.mjs';
import { createPicker } from '../settings/picker.mjs';

// ctx-contract: requires=el,isSignedIn,persist,persistSoon,render,scheduleAutoSync,session,state install-requires=el,isSignedIn,session,state provides=addChildPage,lineTagPicker,renameLine,setFieldValue,toggleLineTag,toggleTaskDone
export function installHomeActions(ctx) {
  const { el, session, isSignedIn } = ctx;
  const S = ctx.state;
function nextOrder() {
  return session.listLocal()
    .filter((page) => page && !page.deleted)
    .reduce((max, page) => Math.max(max, page.order ?? 0), 0) + 1;
}
function addLine(text) {
  // Creation stays in the scope it was typed in: a folder parents the new
  // page, a hashtag tags it, Tasks tags it as a task (the narrowed hashtag
  // when one is picked, otherwise the first task tag), Home leaves it
  // loose. The scope and mode never jump.
  const scope = S.nav.scope ?? { kind: 'home', id: null };
  let parentId = null;
  let tags = [];
  if (scope.kind === 'folder') parentId = scope.id;
  if (scope.kind === 'hashtag' && scope.id) tags = [scope.id];
  if (scope.kind === 'tasks') {
    const taskTags = session.listTags()
      .filter((tag) => tag && !tag.deleted && tag.task === true);
    const chosen = scope.id
      ? taskTags.find((tag) => tag.id === scope.id) ?? taskTags[0]
      : taskTags[0];
    if (chosen) tags = [chosen.id];
    if (scope.id && scope.id !== chosen?.id) tags = [...tags, scope.id];
  }
  const page = createLinePage({
    id: `page-${globalThis.crypto.randomUUID()}`,
    text,
    order: nextOrder(),
    parentId,
    tags,
  });
  if (!page) return false;
  session.setLocal(page);
  S.selectedId = page.id;
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
  return true;
}
function addChildPage(parentId, text) {
  const parent = session.getLocal(parentId);
  if (!parent || parent.deleted) return false;
  const page = createLinePage({
    id: `page-${globalThis.crypto.randomUUID()}`,
    text,
    order: nextOrder(),
    parentId,
  });
  if (!page) return false;
  session.setLocal(page);
  S.selectedId = page.id;
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
  return true;
}
function toggleTaskDone(id) {
  const page = session.getLocal(id);
  if (!page || page.deleted) return;
  S.lineMenuId = null;
  session.setLocal({ ...page, taskDone: page.taskDone !== true });
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
}
function renameLine(id, text) {
  const spec = lineFromText(text);
  const page = session.getLocal(id);
  if (!page || !spec) { ctx.render(); return; }
  // Only a first line that IS the old title is replaced. A first line
  // with its own words is body text and survives the rename untouched:
  // pageBodyText already draws exactly that distinction.
  const renamed = pageWithBodyText(
    { ...page, title: spec.title }, pageBodyText(page));
  session.setLocal(renamed);
  S.selectedId = id;
  ctx.persist();
  ctx.render();
  if (isSignedIn()) ctx.scheduleAutoSync();
}
// One tag-defined field value, saved as an ordinary page write:
// the same conditional PUT and autosync as a word edit, so the
// request budget is unchanged. Clearing a value removes only that
// key; every other stored value, including values for tags or
// fields no longer assigned or defined, is preserved untouched.
function setFieldValue(pageId, tagId, field, raw) {
  const page = session.getLocal(pageId);
  if (!page || page.deleted || !tagId || !field?.id) return false;
  let value;
  if (field.type === 'checkbox') value = raw === true;
  else if (field.type === 'number') {
    const text = String(raw ?? '').trim();
    if (!text) value = undefined;
    else {
      value = Number(text);
      if (!Number.isFinite(value)) { ctx.render(); return false; }
    }
  } else if (field.type === 'date') {
    const text = String(raw ?? '').trim();
    if (!text) value = undefined;
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(text)
      || Number.isNaN(Date.parse(text))) { ctx.render(); return false; }
    else value = text;
  } else {
    const text = String(raw ?? '').trim();
    value = text ? text : undefined;
  }
  const fieldValues = { ...(page.fieldValues ?? {}) };
  const bucket = { ...(fieldValues[tagId] ?? {}) };
  if (value === undefined) delete bucket[field.id];
  else bucket[field.id] = value;
  if (Object.keys(bucket).length) fieldValues[tagId] = bucket;
  else delete fieldValues[tagId];
  if (JSON.stringify(fieldValues) === JSON.stringify(page.fieldValues ?? {})) {
    return true;
  }
  session.setLocal({ ...page, fieldValues });
  ctx.persist();
  if (isSignedIn()) ctx.scheduleAutoSync();
  return true;
}
// A line carries as many tags as it was given, toggled one at a time from
// the definitions this device knows; choosing one never drops the others.
// The picker is one component, moved under the line that opened it, so
// Home never builds a list per row.
// Which line the open list belongs to. The list reports a close before a
// choice, so the id is held here rather than read from the state the close
// has already cleared.
let openLineId = null;
const tagPicker = createPicker({
  id: 'line-tag-picker',
  label: 'Tag this line',
  columns: 1,
  multiple: true,
  onSelect: (value) => toggleLineTagValue(openLineId, value),
  // A dismissed list closes the row with it, so the next tap on the tag
  // icon opens the list again instead of closing a stale row.
  onClose: () => {
    openLineId = null;
    if (S.tagPickerLineId === null) return;
    S.tagPickerLineId = null;
    ctx.render();
  },
});
function tagItems(assignedIds) {
  const items = [];
  for (const tag of session.listTags()) {
    if (tag.deleted) continue;
    items.push({
      value: tag.id,
      icon: tag.icon || null,
      label: `${tag.name} · ${tag.assignedCount} ${tag.assignedCount === 1 ? 'page' : 'pages'}`,
    });
  }
  tagPicker.setItems(items, assignedIds ?? []);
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
  tagItems(page?.tags ?? []);
  ctx.render();
}
function toggleLineTagValue(id, tagId) {
  const page = id ? session.getLocal(id) : null;
  if (!page || !tagId) {
    tagPicker.setValue(page?.tags ?? []);
    return;
  }
  // Toggle exactly this tag and preserve every other assignment. The
  // picker stays open for the next toggle; the list re-renders on close,
  // so focus inside the picker is never rebuilt under the user.
  const tags = (page.tags ?? []).includes(tagId)
    ? page.tags.filter((entry) => entry !== tagId)
    : [...(page.tags ?? []), tagId];
  session.setLocal({ ...page, tags });
  tagPicker.setValue(tags);
  ctx.persist();
  if (isSignedIn()) ctx.scheduleAutoSync();
}
// Typing in the opened page saves on every input, without a render
// that would move the caret. Persist first, then the normal autosync.
el['page-body']?.addEventListener('input', () => {
  const page = S.openPageId ? session.getLocal(S.openPageId) : null;
  if (!page || page.deleted) return;
  const body = el['page-body'];
  session.setLocal(pageWithBodyText(page, body.innerText ?? body.textContent ?? ''));
  ctx.persistSoon();
  if (isSignedIn()) ctx.scheduleAutoSync();
});
// The open page title edits in place: Enter or leaving the field renames
// through the same rename path as the list, preserving body lines.
el['page-title']?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    el['page-title'].blur();
  }
  if (event.key === 'Escape') {
    const page = S.openPageId ? session.getLocal(S.openPageId) : null;
    el['page-title'].value = page?.title ?? '';
    el['page-title'].blur();
  }
});
el['page-title']?.addEventListener('change', () => {
  if (!S.openPageId) return;
  const page = session.getLocal(S.openPageId);
  if (page && el['page-title'].value.trim()
    && el['page-title'].value.trim() !== page.title) {
    renameLine(S.openPageId, el['page-title'].value);
  } else {
    ctx.render();
  }
});
el['search-input']?.addEventListener('input', () => {
  S.searchQuery = el['search-input'].value;
  ctx.render();
  // The render rebuilds the list, never the search field itself; keep the
  // caret where typing left it if focus was dropped to the body.
  if (document.activeElement === document.body) el['search-input'].focus();
});
el['search-input']?.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  el['search-input'].value = '';
  S.searchQuery = '';
  ctx.render();
});
el['home-input']?.addEventListener('submit', (event) => {
  event.preventDefault();
  const field = el['home-new-line'];
  if (field && addLine(field.value)) field.value = '';
});
  ctx.lineTagPicker = tagPicker;
  Object.assign(ctx, {
    renameLine, toggleLineTag, addChildPage, toggleTaskDone, setFieldValue,
  });
}
