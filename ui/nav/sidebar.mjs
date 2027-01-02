// PIXIE ui/nav/sidebar: the navigation column. A PIXIE header with pin and
// collapse, Home, the folder tree with counts, the Tasks block, the hashtags
// with their counts and colour dots, and the account row at the foot. Every
// folder and page row carries its own dots menu (rename, change icon on a
// folder, delete) and can be picked up with a long press to be dropped into a
// folder, between rows, or on Home. Rendering only: the model, the current
// scope and the callbacks come from ui/app/nav-render.
import { createIcon } from '../icons.mjs';

function glyph(name) {
  const holder = document.createElement('span');
  holder.className = 'sb-glyph';
  holder.append(createIcon(name));
  return holder;
}

// A count of zero is never drawn: an empty counter reads as clutter, so the
// row shows nothing at all instead of a zero.
function countNode(value) {
  const count = document.createElement('span');
  count.className = 'sb-count';
  count.textContent = String(value);
  return value > 0 ? count : null;
}

function named(className, text) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

function headRow(nav, handlers) {
  const head = document.createElement('div');
  head.className = 'sb-head';
  const word = document.createElement('span');
  word.className = 'sb-word';
  word.textContent = 'PIXIE';
  head.append(word);
  const tools = document.createElement('span');
  tools.className = 'sb-tools';
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'sb-icon';
  pin.setAttribute('aria-label', 'Pin the sidebar open');
  pin.setAttribute('aria-pressed', String(Boolean(nav.pinned)));
  if (nav.pinned) pin.classList.add('is-on');
  pin.append(glyph('pin'));
  pin.addEventListener('click', () => handlers.onPin());
  const collapse = document.createElement('button');
  collapse.type = 'button';
  collapse.className = 'sb-icon';
  collapse.setAttribute('aria-label', 'Collapse the sidebar');
  collapse.append(glyph('panel'));
  collapse.addEventListener('click', () => handlers.onCollapse());
  tools.append(pin, collapse);
  head.append(tools);
  return head;
}

function labelRow(name, addLabel, onAdd) {
  const row = document.createElement('div');
  row.className = 'sb-label';
  row.textContent = name;
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'sb-add';
  add.setAttribute('aria-label', addLabel);
  add.append(glyph('plus'));
  add.addEventListener('click', () => onAdd());
  row.append(add);
  return row;
}

function homeRow(model, scope, onSelect, onDrop) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'sb-row';
  row.setAttribute('aria-label', 'Home');
  row.dataset.scope = 'home';
  row.dataset.kind = 'home';
  if (scope.kind === 'home') row.classList.add('is-active');
  const homeName = document.createElement('span');
  homeName.className = 'sb-name';
  homeName.textContent = 'Home';
  row.append(glyph('home'), homeName);
  const homeCount = countNode(model.homeCount);
  if (homeCount) row.append(homeCount);
  row.addEventListener('click', () => onSelect({ kind: 'home', id: null }));
  row.addEventListener('dragover', (event) => { event.preventDefault(); row.classList.add('is-drop'); });
  row.addEventListener('dragleave', () => row.classList.remove('is-drop'));
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    row.classList.remove('is-drop');
    onDrop(event.dataTransfer.getData('text/plain'), null);
  });
  return row;
}

function rowMenu(row, handlers) {
  const menu = document.createElement('div');
  menu.className = 'sb-menu';
  const rename = document.createElement('button');
  rename.type = 'button';
  rename.className = 'sb-menu-item sb-menu-rename';
  rename.append(glyph('edit'), document.createTextNode('Rename'));
  rename.addEventListener('click', () => handlers.onRename(row.id));
  menu.append(rename);
  if (row.kind === 'folder') {
    const icon = document.createElement('button');
    icon.type = 'button';
    icon.className = 'sb-menu-item sb-menu-icon';
    icon.append(glyph('book'), document.createTextNode('Change icon'));
    icon.addEventListener('click', () => handlers.onIcon(row.id));
    menu.append(icon);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'sb-menu-item sb-menu-delete';
  remove.append(glyph('delete'), document.createTextNode('Delete'));
  remove.addEventListener('click', () => handlers.onDelete(row.id));
  menu.append(remove);
  return menu;
}

function renameField(row, handlers) {
  const input = document.createElement('input');
  input.className = 'sb-rename';
  input.type = 'text';
  input.value = row.name;
  input.setAttribute('aria-label', `Rename ${row.name}`);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); handlers.onRenameDone(row.id, input.value); }
    if (event.key === 'Escape') { event.preventDefault(); handlers.onRenameDone(row.id, null); }
  });
  return input;
}

// One row of the tree: a folder (it holds pages) or a page inside one. Both
// carry their own dots menu; both can be picked up with a long press.
function rowItem(row, { scope, nav, editingId, iconPickerId, iconPicker }, handlers) {
  const holder = document.createElement('div');
  holder.className = 'sb-tree';
  holder.style.setProperty('--sb-depth', String(row.depth ?? 0));
  if (editingId === row.id) {
    holder.append(renameField(row, handlers));
    return holder;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sb-row';
  button.dataset.scope = row.id;
  button.dataset.kind = row.kind;
  button.setAttribute('aria-label', row.name);
  if (row.kind === 'folder') button.draggable = true;
  if (scope.kind === 'folder' && scope.id === row.id) button.classList.add('is-active');
  if (row.kind === 'folder') {
    const lead = document.createElement('span');
    lead.className = 'sb-chevron';
    if (row.hasChildren) lead.append(glyph('chevron'));
    button.append(lead);
  }
  button.append(glyph(row.icon ?? 'book'));
  const name = document.createElement('span');
  name.className = 'sb-name';
  name.textContent = row.name;
  button.append(name);
  if (row.kind === 'folder') {
    const count = countNode(row.count);
    if (count) button.append(count);
  }
  button.addEventListener('click', () => {
    if (row.kind === 'page' && handlers.onOpen) { handlers.onOpen(row.id); return; }
    handlers.onSelect({ kind: 'folder', id: row.kind === 'folder' ? row.id : row.parentId });
  });
  if (row.kind === 'folder') {
    button.addEventListener('dragstart', (event) => event.dataTransfer.setData('text/plain', row.id));
    button.addEventListener('dragover', (event) => { event.preventDefault(); holder.classList.add('is-drop'); });
    button.addEventListener('dragleave', () => holder.classList.remove('is-drop'));
    button.addEventListener('drop', (event) => {
      event.preventDefault();
      holder.classList.remove('is-drop');
      const dropped = event.dataTransfer.getData('text/plain');
      if (dropped && dropped !== row.id) handlers.onDrop(dropped, row.id);
    });
  }
  const dots = document.createElement('button');
  dots.type = 'button';
  dots.className = 'sb-dots';
  dots.setAttribute('aria-label', `${row.kind === 'folder' ? 'Folder' : 'Page'} actions for ${row.name}`);
  dots.setAttribute('aria-expanded', String(nav.menuId === row.id));
  dots.append(glyph('more'));
  dots.addEventListener('click', () => handlers.onMenu(row.id));
  holder.append(button, dots);
  if (nav.menuId === row.id) holder.append(rowMenu(row, handlers));
  if (iconPickerId === row.id && iconPicker) {
    const panel = document.createElement('div');
    panel.className = 'sb-icon-picker';
    panel.append(iconPicker.element);
    holder.append(panel);
  }
  return holder;
}

function tasksRow(model, scope, onSelect) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'sb-row';
  row.setAttribute('aria-label', 'Tasks');
  if (scope.kind === 'tasks' && !scope.id) row.classList.add('is-active');
  const tasksName = document.createElement('span');
  tasksName.className = 'sb-name';
  tasksName.textContent = 'Tasks';
  const tasksSub = document.createElement('span');
  tasksSub.className = 'sb-sub';
  tasksSub.textContent = 'All hashtags';
  row.append(glyph('check'), tasksName, tasksSub);
  const tasksCount = countNode(model.taskCount);
  if (tasksCount) row.append(tasksCount);
  row.addEventListener('click', () => onSelect({ kind: 'tasks', id: null }));
  return row;
}

function hashtagRow(tag, scope, onSelect) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'sb-row';
  row.setAttribute('aria-label', `#${tag.name}`);
  row.dataset.scope = tag.id;
  const on = (scope.kind === 'hashtag' && scope.id === tag.id)
    || (scope.kind === 'tasks' && scope.id === tag.id);
  if (on) row.classList.add('is-active');
  const dot = document.createElement('span');
  dot.className = 'sb-dot';
  if (tag.color) dot.dataset.tagColor = tag.color;
  const tagName = document.createElement('span');
  tagName.className = 'sb-name';
  tagName.textContent = `#${tag.name.replace(/^#/, '')}`;
  row.append(dot, tagName);
  const tagCount = countNode(tag.count);
  if (tagCount) row.append(tagCount);
  row.addEventListener('click', () => onSelect({ kind: 'hashtag', id: tag.id }));
  return row;
}

function footRow(handlers) {
  const foot = document.createElement('div');
  foot.className = 'sb-foot';
  const user = document.createElement('button');
  user.type = 'button';
  user.className = 'sb-user';
  user.setAttribute('aria-label', 'Account');
  const avatar = document.createElement('span');
  avatar.className = 'sb-avatar';
  avatar.textContent = 'HS';
  const accountName = document.createElement('span');
  accountName.className = 'sb-name';
  accountName.textContent = 'Account';
  user.append(avatar, accountName);
  user.addEventListener('click', () => handlers.onUser());
  const theme = document.createElement('button');
  theme.type = 'button';
  theme.className = 'sb-icon';
  theme.setAttribute('aria-label', 'Theme');
  theme.append(glyph('moon'));
  theme.addEventListener('click', () => handlers.onTheme());
  foot.append(user, theme);
  return foot;
}

export function renderSidebar(container, {
  model, nav, scope, editingId, iconPicker, iconPickerId,
}, handlers) {
  if (!container) return;
  const signature = JSON.stringify([model, scope, nav.menuId, nav.pinned, editingId, iconPickerId]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  const list = document.createElement('div');
  list.className = 'sb-list';
  list.append(homeRow(model, scope, handlers.onSelect, handlers.onDrop));
  list.append(labelRow('Folders', 'Add a folder', handlers.onAddFolder));
  if (!model.folderRows.length) {
    const none = named('sb-empty', 'No folders yet.');
    list.append(none);
  }
  for (const row of model.folderRows) {
    list.append(rowItem(row, { scope, nav, editingId, iconPicker, iconPickerId }, handlers));
  }
  const gap = document.createElement('span');
  gap.className = 'sb-gap';
  list.append(gap);
  list.append(tasksRow(model, scope, handlers.onSelect));
  list.append(labelRow('Hashtags', 'Add a hashtag', handlers.onAddTag));
  if (!model.hashtags.length) {
    const none = named('sb-empty', 'No hashtags yet.');
    list.append(none);
  }
  for (const tag of model.hashtags) list.append(hashtagRow(tag, scope, handlers.onSelect));
  container.replaceChildren(headRow(nav, handlers), list, footRow(handlers));
  if (!container.dataset.drag) {
    container.dataset.drag = '1';
    enableLongPressDrag(container, handlers);
  }
}

// Long press picks a row up; moving it over another row shows where it will
// land: on a folder to move the page in, between rows to set its order, on
// Home to take it back out. A press that moves before the hold elapses is a
// scroll, and the click that follows a drop is swallowed so the drop does not
// also change the scope.
const HOLD_MS = 400;
function enableLongPressDrag(container, handlers) {
  let timer = null;
  let dragged = null;
  let startX = 0;
  let startY = 0;
  const clearMarks = () => {
    for (const node of container.querySelectorAll(
      '.is-dragging, .is-drop-target, .is-insert-before, .is-insert-after',
    )) node.classList.remove('is-dragging', 'is-drop-target', 'is-insert-before', 'is-insert-after');
  };
  const stop = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    clearMarks();
    dragged = null;
  };
  const targetAt = (x, y) => {
    const node = document.elementFromPoint(x, y);
    const row = node?.closest?.('.sb-row');
    if (!row || !container.contains(row)) return null;
    const box = row.getBoundingClientRect();
    return { row, before: y < box.top + box.height / 2 };
  };
  function onMove(event) {
    if (!dragged) return;
    clearMarks();
    dragged.classList.add('is-dragging');
    const hit = targetAt(event.clientX, event.clientY);
    if (!hit || hit.row.dataset.scope === dragged.dataset.scope) return;
    if (hit.row.dataset.kind === 'folder' || hit.row.dataset.kind === 'home') {
      hit.row.classList.add('is-drop-target');
    } else if (hit.before) {
      hit.row.classList.add('is-insert-before');
    } else {
      hit.row.classList.add('is-insert-after');
    }
  }
  function onUp(event) {
    const from = dragged?.dataset.scope ?? null;
    const hit = dragged ? targetAt(event.clientX, event.clientY) : null;
    const target = hit && hit.row.dataset.scope !== from
      ? { scope: hit.row.dataset.scope, kind: hit.row.dataset.kind, before: hit.before }
      : null;
    const moved = Boolean(dragged);
    stop();
    if (!moved) return;
    container.addEventListener('click', (click) => {
      click.stopPropagation();
      click.preventDefault();
    }, { capture: true, once: true });
    if (target) handlers.onDragEnd(from, target);
  }
  container.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const row = event.target.closest?.('.sb-row');
    if (!row || !container.contains(row) || event.target.closest('.sb-dots')) return;
    startX = event.clientX;
    startY = event.clientY;
    timer = setTimeout(() => {
      timer = null;
      dragged = row;
      row.classList.add('is-dragging');
    }, HOLD_MS);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  container.addEventListener('pointermove', (event) => {
    if (!timer) return;
    if (Math.abs(event.clientX - startX) > 8 || Math.abs(event.clientY - startY) > 8) {
      clearTimeout(timer);
      timer = null;
    }
  });
}
