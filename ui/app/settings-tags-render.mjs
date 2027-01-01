// PIXIE ui/app/settings-tags-render: Tags panel rendering only.
// Installed by ui/app.mjs with the shared ctx and S. The tag, icon,
// and color choices are square drop lists built from one component;
// this module feeds them the definitions and paints the preview chip.
import { createIcon } from '../icons.mjs';
import { createPicker } from '../settings/picker.mjs';
import { tagFlags } from '../../features/tags/tag-flags.mjs';

export const TAG_ICONS = Object.freeze([
  'star', 'moon', 'heart', 'briefcase', 'check', 'dot', 'tag', 'date',
  'reminder', 'device', 'sync', 'automation', 'advanced', 'repeat', 'user',
  'move', 'delete', 'up', 'down', 'indent', 'outdent',
  'book', 'cart', 'mail', 'camera', 'music', 'home',
  'money', 'food', 'idea', 'travel', 'call', 'health',
]);
export const TAG_COLORS = Object.freeze([
  'accent', 'violet', 'indigo', 'blue', 'sky', 'cyan', 'teal', 'mint',
  'green', 'lime', 'amber', 'orange', 'sand', 'brown', 'red', 'rose',
  'pink', 'neutral',
]);
// The tag list offers a new definition as one more choice, so creating
// a tag never needs a second button next to Save.
export const NEW_TAG_VALUE = '__new__';

export function installSettingsTagsRender(ctx) {
  const { el, session, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
  const tagPicker = createPicker({
    id: 'tag-picker-button', label: 'Tag', columns: 1,
    onSelect: (value) => {
      S.blockedTagId = null;
      S.selectedTagId = value === NEW_TAG_VALUE ? null : value;
      S.filledTagId = undefined;
      ctx.render();
    },
  });
  const iconPicker = createPicker({
    id: 'tag-icon-button', label: 'Icon', columns: 6,
    items: [{ value: '', label: 'None' }, ...TAG_ICONS.map((name) => ({
      value: name, icon: name, label: name,
    }))],
    onSelect: () => ctx.render(),
  });
  const colorPicker = createPicker({
    id: 'tag-color-button', label: 'Color', columns: 6,
    items: [{ value: '', label: 'No color' }, ...TAG_COLORS.map((name) => ({
      value: name, color: name, label: name,
    }))],
    onSelect: () => ctx.render(),
  });
  el['tag-picker'].replaceChildren(tagPicker.element);
  el['tag-icon-picker'].replaceChildren(iconPicker.element);
  el['tag-color-picker'].replaceChildren(colorPicker.element);
  ctx.tagPickers = { tag: tagPicker, icon: iconPicker, color: colorPicker };

function renderTagPreview(selected) {
  const chip = el['tag-preview'];
  const name = el['tag-name'].value.trim() || selected?.name || 'Tag';
  const color = colorPicker.value;
  if (color) chip.dataset.tagColor = color; else delete chip.dataset.tagColor;
  const icon = iconPicker.value;
  chip.replaceChildren(
    ...(icon ? [createIcon(icon, { className: 'picker-option-icon' })] : []),
    document.createTextNode(name),
  );
}
function renderTagCardHead(selected) {
  const name = el['tag-name'].value.trim() || selected?.name || 'Tag';
  el['tag-card-chip-name'].textContent = name;
  const color = colorPicker.value || selected?.color || '';
  if (color) el['tag-card-chip'].dataset.tagColor = color;
  else delete el['tag-card-chip'].dataset.tagColor;
  const count = selected?.assignedCount ?? 0;
  el['tag-card-count'].textContent = selected
    ? `${count} ${count === 1 ? 'page' : 'pages'}`
    : 'Not saved yet';
}

function renderTagsPanel() {
  const list = session.listTags();
  if (S.selectedTagId && !list.some((tag) => tag.id === S.selectedTagId)) {
    S.selectedTagId = list[0]?.id ?? null;
  }
  const items = list.map((tag) => ({
    value: tag.id,
    icon: tag.icon || null,
    label: `${tag.deleted ? '[deleted] ' : ''}${tag.name} · `
      + `${tag.assignedCount} ${tag.assignedCount === 1 ? 'page' : 'pages'}`,
  }));
  items.push({ value: NEW_TAG_VALUE, label: '+ New tag', kind: 'action' });
  const selectSignature = JSON.stringify(items);
  if (selectSignature !== S.tagSelectSignature) {
    S.tagSelectSignature = selectSignature;
    tagPicker.setItems(items, S.selectedTagId ?? NEW_TAG_VALUE);
  }
  tagPicker.setValue(S.selectedTagId ?? NEW_TAG_VALUE);
  const selected = list.find((tag) => tag.id === S.selectedTagId) ?? null;
  if (S.filledTagId !== S.selectedTagId) {
    S.filledTagId = S.selectedTagId;
    ctx.setValue(el['tag-name'], selected?.name ?? '');
    iconPicker.setValue(selected?.icon ?? '');
    colorPicker.setValue(selected?.color ?? '');
    // The flags are part of the draft, not of the painted tag: a render must
    // never undo a switch he just moved before he saves it.
    S.tagFlagsDraft = tagFlags(selected);
  }
  renderTagPreview(selected);
  renderTagCardHead(selected);
  const signedIn = isSignedIn() && !accountBinding.quarantineFor('microsoft');
  // The two flags are part of the definition, so they read off the selected
  // tag and go back through the same save. A new tag starts as neither.
  const flags = S.tagFlagsDraft ?? tagFlags(selected);
  el['tag-task'].checked = flags.task === true;
  el['tag-personal'].checked = flags.personal === true;
  el['tag-task'].disabled = !signedIn || S.syncing;
  el['tag-personal'].disabled = !signedIn || S.syncing;
  el['tag-save'].disabled = !signedIn || S.syncing;
  el['tag-save'].textContent = selected ? 'Save changes' : 'Create tag';
  el['tag-delete'].disabled = !signedIn || S.syncing || !selected || selected.deleted;
  el['tag-unassign-delete'].hidden = !S.selectedTagId || S.blockedTagId !== S.selectedTagId;
  el['tag-unassign-delete'].disabled = !signedIn || S.syncing;
  const held = session.tagHeldIssues();
  const heldDisabled = !signedIn || S.syncing;
  const heldSignature = JSON.stringify([held, heldDisabled]);
  if (heldSignature !== S.tagHeldSignature) {
    S.tagHeldSignature = heldSignature;
    el['tag-held'].replaceChildren(...held.map((issue) => {
      const tag = session.tags.get(issue.tagId);
      const item = document.createElement('div');
      item.className = 'tag-held-item';
      const text = document.createElement('p');
      text.textContent = `Held: tag "${tag?.name ?? issue.tagId}" was deleted but is still assigned to ${issue.pageIds.length} page(s). The assignment is preserved. Choose one:`;
      const actions = document.createElement('div');
      actions.className = 'actions';
      for (const [action, label] of [
        ['restore', 'Restore tag'], ['unassign', 'Unassign from pages'],
      ]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.tagHeldAction = action;
        button.dataset.tagId = issue.tagId;
        button.disabled = heldDisabled;
        button.textContent = label;
        actions.append(button);
      }
      item.append(text, actions);
      return item;
    }));
  }
  const conflict = session.tags.conflicts()[0] ?? null;
  el['tag-conflict'].hidden = !conflict;
  if (conflict) {
    el['tag-conflict-note'].textContent =
      `Tag conflict (${conflict.conflicts.map((item) => item.reason).join(', ')}): ` +
      `your edit "${conflict.local.name}" versus cloud "${conflict.remote.name}". ` +
      'Nothing was overwritten; choose the final definition.';
  }
  el['tag-conflict-mine'].disabled = !signedIn || S.syncing || !conflict;
  el['tag-conflict-cloud'].disabled = !signedIn || S.syncing || !conflict;
}

  Object.assign(ctx, { renderTagPreview, renderTagsPanel });
}
