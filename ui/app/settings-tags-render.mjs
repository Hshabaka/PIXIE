// PIXIE ui/app/settings-tags-render: Tags panel rendering only.
// Installed by ui/app.mjs with the shared ctx and S. The tag, icon,
// and color choices are square drop lists built from one component;
// this module feeds them the definitions and paints the preview chip.
import { createPicker } from '../settings/picker.mjs';
import {
  TAG_FIELD_TYPE_OPTIONS, tagFieldDraft, tagFlags,
} from '../../features/tags/tag-flags.mjs';
import { TAG_COLORS, TAG_ICONS } from '../../features/theme/theme-model.mjs';

// The tag list offers a new definition as one more choice, so creating
// a tag never needs a second button next to Save.
export const NEW_TAG_VALUE = '__new__';

// ctx-contract: requires=accountBinding,el,isSignedIn,render,session,setValue,state install-requires=accountBinding,el,isSignedIn,session,state provides=renderTagChip,renderTagsPanel,tagPickers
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

// The header chip is the tag's own face: its colour dot and the name, taken
// from what he is typing so it reads like the tag before it is saved. The
// count belongs to the saved tag, so it is painted only when there is one.
function renderTagChip() {
  const typed = el['tag-name'].value.trim();
  el['tag-card-chip-name'].textContent = typed
    || el['tag-card-chip-name'].dataset.savedName || 'Tag';
  const color = colorPicker.value;
  if (color) el['tag-card-chip'].dataset.tagColor = color;
  else delete el['tag-card-chip'].dataset.tagColor;
}

function renderTagCardHead(selected) {
  el['tag-card-chip-name'].dataset.savedName = selected?.name ?? 'Tag';
  renderTagChip();
  const count = selected?.assignedCount ?? 0;
  el['tag-card-count'].textContent = selected
    ? `${count} ${count === 1 ? 'page' : 'pages'}`
    : 'Not saved yet';
}

// One row per field definition in the draft: its name, its input
// type, and a remove button. The rows rebuild only when the set of
// field ids or the disabled state changes, so typing a name or
// picking a type (both draft-only until Save, like the flags) is
// never rebuilt under the user's hands. Removing a row removes the
// definition on save; stored page values stay where they are.
function renderTagFields(disabled) {
  const draft = S.tagFieldsDraft ?? [];
  const signature = JSON.stringify([
    S.selectedTagId, draft.map((field) => field.id), disabled,
  ]);
  el['tag-field-add'].disabled = disabled;
  if (signature === S.tagFieldsSignature) return;
  S.tagFieldsSignature = signature;
  el['tag-fields'].replaceChildren(...draft.map((field) => {
    const row = document.createElement('div');
    row.className = 'settings-field-grid';
    row.dataset.fieldId = field.id;
    const nameLabel = document.createElement('label');
    nameLabel.className = 'settings-field';
    const nameCaption = document.createElement('span');
    nameCaption.className = 'settings-field-label';
    nameCaption.textContent = 'Field name';
    const name = document.createElement('input');
    name.type = 'text';
    name.value = field.name ?? '';
    name.disabled = disabled;
    name.dataset.tagFieldName = field.id;
    name.setAttribute('aria-label', 'Field name');
    nameLabel.append(nameCaption, name);
    const typeLabel = document.createElement('label');
    typeLabel.className = 'settings-field';
    const typeCaption = document.createElement('span');
    typeCaption.className = 'settings-field-label';
    typeCaption.textContent = 'Input type';
    const type = document.createElement('select');
    type.disabled = disabled;
    type.dataset.tagFieldType = field.id;
    type.setAttribute('aria-label', 'Field input type');
    for (const option of TAG_FIELD_TYPE_OPTIONS) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      type.append(node);
    }
    type.value = field.type;
    typeLabel.append(typeCaption, type);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'settings-icon-button';
    remove.disabled = disabled;
    remove.dataset.tagFieldRemove = field.id;
    remove.textContent = 'Remove field';
    remove.setAttribute('aria-label',
      `Remove field ${field.name || 'unnamed'} (saved page values are kept)`);
    row.append(nameLabel, typeLabel, remove);
    return row;
  }));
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
    S.tagFieldsDraft = tagFieldDraft(selected);
    S.tagFieldsSignature = null;
  }
  renderTagCardHead(selected);
  const signedIn = isSignedIn() && !accountBinding.quarantineFor('microsoft');
  // The two flags are part of the definition, so they read off the selected
  // tag and go back through the same save. A new tag starts as neither.
  const flags = S.tagFlagsDraft ?? tagFlags(selected);
  el['tag-task'].checked = flags.task === true;
  el['tag-personal'].checked = flags.personal === true;
  el['tag-task'].disabled = !signedIn || S.syncing;
  el['tag-personal'].disabled = !signedIn || S.syncing;
  renderTagFields(!signedIn || S.syncing);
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

  Object.assign(ctx, { renderTagChip, renderTagsPanel });
}
