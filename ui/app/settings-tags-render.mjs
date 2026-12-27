// PIXIE ui/app/settings-tags-render: Tags panel rendering only.
// Installed by ui/app.mjs with the shared ctx and S.
import { tagVisualOptions } from '../../features/tags/tag-options.mjs';

export function installSettingsTagsRender(ctx) {
  const { el, session, accountBinding, isSignedIn } = ctx;
  const S = ctx.state;
// The icon and colour choices come from the registered tokens, the
// same list the Tags screen offers, so this panel holds no second copy.
function fillVisualSelects() {
  if (S.visualsFilled) return;
  const { icons, colors } = tagVisualOptions();
  const fill = (element, values) => {
    element.append(...values.map((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      return option;
    }));
  };
  fill(el['tag-icon'], icons);
  fill(el['tag-color'], colors);
  S.visualsFilled = true;
}
function renderTagsPanel() {
  fillVisualSelects();
  const list = session.listTags();
  if (S.selectedTagId && !list.some((tag) => tag.id === S.selectedTagId)) {
    S.selectedTagId = list[0]?.id ?? null;
  }
  if (!S.selectedTagId && list.length) S.selectedTagId = list[0].id;
  const selectSignature = JSON.stringify(list.map((tag) =>
    [tag.id, tag.name, tag.icon, tag.deleted, tag.assignedCount]));
  if (selectSignature !== S.tagSelectSignature) {
    S.tagSelectSignature = selectSignature;
    el['tag-select'].replaceChildren(...list.map((tag) => {
      const option = document.createElement('option');
      option.value = tag.id;
      option.textContent = `${tag.deleted ? '[deleted] ' : ''}${tag.icon ? `${tag.icon} ` : ''}${tag.name} · assigned ${tag.assignedCount}`;
      return option;
    }));
  }
  ctx.setValue(el['tag-select'], S.selectedTagId ?? '');
  el['tag-select'].disabled = !list.length;
  const selected = list.find((tag) => tag.id === S.selectedTagId) ?? null;
  if (S.filledTagId !== S.selectedTagId) {
    S.filledTagId = S.selectedTagId;
    ctx.setValue(el['tag-name'], selected?.name ?? '');
    ctx.setValue(el['tag-icon'], selected?.icon ?? '');
    ctx.setValue(el['tag-color'], selected?.color ?? '');
  }
  const signedIn = isSignedIn() && !accountBinding.quarantineFor('microsoft');
  el['tag-refresh'].disabled = !signedIn || S.syncing;
  el['tag-create'].disabled = !signedIn || S.syncing;
  el['tag-save'].disabled = !signedIn || S.syncing || !selected;
  el['tag-delete'].disabled = !signedIn || S.syncing || !selected || selected.deleted;
  el['tag-unassign-delete'].hidden = S.blockedTagId !== S.selectedTagId;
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

  Object.assign(ctx, { renderTagsPanel });
}
