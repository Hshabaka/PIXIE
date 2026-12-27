// PIXIE ui/outline: selected-row edit bar component.
// Seven actions in screenshot order: outdent, indent, move,
// delete, tag, up, down. Move/tag open one panel under the bar.
// Availability and updates come from features/pages; every
// visual value comes from Theme tokens.
const ICONS = {
  outdent: ['M11 6l-6 6 6 6', 'M19 6l-6 6 6 6'],
  indent: ['M5 6l6 6-6 6', 'M13 6l6 6-6 6'],
  move: [
    'M12 3v18', 'M3 12h18',
    'M8.5 6.5L12 3l3.5 3.5', 'M8.5 17.5L12 21l3.5-3.5',
    'M6.5 8.5L3 12l3.5 3.5', 'M17.5 8.5L21 12l-3.5 3.5',
  ],
  delete: [
    'M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13',
    'M10 11v6', 'M14 11v6',
  ],
  tag: [
    'M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-9z',
    'M7.5 7.5h.01',
  ],
  up: ['M12 20V5', 'M5 12l7-7 7 7'],
  down: ['M12 4v15', 'M5 12l7 7 7-7'],
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('outline-edit-icon');
  for (const d of ICONS[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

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
  button.append(icon(action));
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
