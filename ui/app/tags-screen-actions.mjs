// PIXIE ui/app/tags-screen-actions: the Tags screen and its actions.
// Installed by ui/app.mjs with the shared ctx and S. Definitions and
// their page counts come from the tag session; every edit runs
// through the same measured tag operation as a name or color change,
// so a field edit is reported in Diagnostics exactly like the rest.
import { renderTagsScreen } from '../tags/tags-screen.mjs';
import { renderTagDetail } from '../tags/tag-detail.mjs';
import { tagVisualOptions } from '../../features/tags/tag-options.mjs';

const BUDGET = 'definition write: device-active-stat + tag-write-put (2)';

export function installTagsScreen(ctx) {
  const { el, session } = ctx;
  const S = ctx.state;
function pagesFor(tagId) {
    return session.listLocal()
      .filter((page) => !page.deleted && (page.tags ?? []).includes(tagId))
      .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  }
function describeResult(result) {
    const tag = result?.tag;
    return tag
      ? `Tag ${tag.name} saved: ${(tag.fields ?? []).length} fields, ${tag.task ? 'task' : 'not a task'}.`
      : `Tag ${result?.status ?? 'unknown'}.`;
  }
async function tagWrite(label, action) {
    const result = await ctx.tagAction(label, BUDGET, action, describeResult);
    el['tags-screen-status'].textContent = result
      ? describeResult(result)
      : 'The tag change did not run. Diagnostics has the reason.';
    render();
    return result;
  }
function openPage(pageId) {
    S.activeView = 'home';
    S.selectedId = pageId;
    S.focusedPageId = pageId;
    ctx.render();
    // The page opens in the picture's own page screen, the one the app keeps.
    ctx.panels?.openPage?.(pageId);
  }
function handlersFor(tag) {
    return {
      onTagRename: (name) => {
        if (name.trim() && name.trim() !== tag.name) {
          tagWrite('rename', () => session.tags.updateTag(tag.id, { name: name.trim() }));
        }
      },
      onTask: (task) => tagWrite('task flag', () => session.tags.setTask(tag.id, task)),
      onIcon: (icon) => tagWrite('icon', () => session.tags.updateTag(tag.id, { icon })),
      onColor: (color) => tagWrite('colour', () => session.tags.updateTag(tag.id, { color })),
      onRename: (field, name) => {
        if (name.trim() && name.trim() !== field.name) {
          tagWrite('field name', () => session.tags.updateField(tag.id, field.id, { name: name.trim() }));
        }
      },
      onRetype: (field, type) => tagWrite('field type', () => session.tags.updateField(tag.id, field.id, { type })),
      onMove: (field, offset) => tagWrite('field order', () => session.tags.moveField(tag.id, field.id, offset)),
      onRemove: (field) => tagWrite('field remove', () => session.tags.removeField(tag.id, field.id)),
      onAddField: (name, type) => tagWrite('field add', () => session.tags.addField(tag.id, {
        fieldId: `field-${globalThis.crypto.randomUUID()}`,
        name,
        type,
        options: type === 'options' ? [{ id: 'option-1', label: 'Option 1' }] : [],
      })),
      onOpenPage: openPage,
    };
  }
function render() {
    const tags = session.tags.list();
    if (S.tagsSelectedId && !tags.some((tag) => tag.id === S.tagsSelectedId)) S.tagsSelectedId = null;
    if (!S.tagsSelectedId && tags.length) S.tagsSelectedId = tags[0].id;
    renderTagsScreen(el['tags-list'], {
      tags,
      selectedId: S.tagsSelectedId,
      onSelect: (id) => { S.tagsSelectedId = id; render(); },
    });
    const selected = tags.find((tag) => tag.id === S.tagsSelectedId) ?? null;
    if (!selected) { el['tag-detail'].replaceChildren(); return; }
    renderTagDetail(el['tag-detail'], {
      tag: selected,
      pages: pagesFor(selected.id),
      visuals: tagVisualOptions(),
      handlers: handlersFor(selected),
    });
  }
async function createTag() {
    const result = await tagWrite('create', () => session.tags.createTag({
      id: `tag-${globalThis.crypto.randomUUID()}`,
      name: `Tag ${session.tags.list().length + 1}`,
      icon: 'tag',
      color: 'neutral',
    }));
    if (result?.tag?.id) { S.tagsSelectedId = result.tag.id; ctx.render(); }
  }
function open() {
    S.activeView = 'tags';
    S.userMenuOpen = false;
    render();
    ctx.renderViewChrome();
    el['close-tags'].focus();
  }
  el['open-tags'].addEventListener('click', open);
  el['close-tags'].addEventListener('click', () => {
    S.activeView = 'home';
    ctx.renderViewChrome();
    el['user-menu-button'].focus();
  });
  el['tags-new'].addEventListener('click', () => { void createTag(); });
  Object.assign(ctx, {
    renderTagsScreen: render, openTagsScreen: open, createTag,
  });
}
