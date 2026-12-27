// PIXIE ui/outline: selected-row edit bar component.
// Seven actions in screenshot order: outdent, indent, move,
// delete, tag, up, down. Move/tag open one panel under the bar.
// Availability and updates come from features/pages; every
// visual value comes from Theme tokens. Icon shapes live in
// ui/icons.mjs only.
import { createIcon } from '../icons.mjs';

function actionButton(action, label, enabled, onAction, panel) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'outline-edit-button';
  button.dataset.outlineAction = action;
  button.disabled = !enabled;
  button.title = label;
  button.setAttribute('aria-label', label);
  if (action === 'move' || action === 'tag') {
    button.setAttribute('aria-expanded', panel === action ? 'true' : 'false');
  }
  button.append(createIcon(action, { className: 'outline-edit-icon' }));
  button.addEventListener('click', () => onAction(action));
  return button;
}

function movePanel(state, onAction) {
  const panel = document.createElement('div');
  panel.className = 'outline-edit-panel outline-move-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', `Move ${state.title} to`);
  for (const target of state.moveTargets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `outline-move-target outline-depth-${Math.min(target.depth, 12)}`;
    button.dataset.moveTarget = target.id ?? '';
    button.disabled = target.current;
    if (target.current) button.setAttribute('aria-current', 'true');
    button.textContent = target.current
      ? `${target.title} (current)` : target.title;
    button.addEventListener('click', () => onAction('move', target.id));
    panel.append(button);
  }
  return panel;
}

function tagPanel(state, onAction) {
  const panel = document.createElement('div');
  panel.className = 'outline-edit-panel outline-tag-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', `Tags for ${state.title}`);
  for (const tag of state.tagOptions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'outline-tag-toggle';
    button.dataset.tagId = tag.id;
    button.dataset.tagColor = tag.colorToken;
    button.setAttribute('aria-pressed', tag.assigned ? 'true' : 'false');
    button.textContent = `${tag.icon ? `${tag.icon} ` : ''}# ${tag.name}`;
    button.addEventListener('click', () => onAction('tag', tag.id));
    panel.append(button);
  }
  return panel;
}

export function createOutlineEditBar(row, state, { panel, onAction }) {
  const item = document.createElement('li');
  item.className = `outline-edit outline-depth-${Math.min(row.depth, 12)}`;
  item.dataset.pageId = row.id;
  const bar = document.createElement('div');
  bar.className = 'outline-edit-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', `Edit ${state.title}`);
  bar.append(
    actionButton('outdent', 'Outdent (make parent level)', state.canOutdent, onAction, panel),
    actionButton('indent', 'Indent (make child of previous row)', state.canIndent, onAction, panel),
    actionButton('move', 'Move to another page', state.canMove, onAction, panel),
    actionButton('delete', 'Delete page', state.canDelete, onAction, panel),
    actionButton('tag', 'Assign tags', state.canTag, onAction, panel),
    actionButton('up', 'Move up', state.canUp, onAction, panel),
    actionButton('down', 'Move down', state.canDown, onAction, panel),
  );
  item.append(bar);
  if (panel === 'move' && state.canMove) item.append(movePanel(state, onAction));
  if (panel === 'tag' && state.canTag) item.append(tagPanel(state, onAction));
  return item;
}
