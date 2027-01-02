// PIXIE ui/nav/sidebar: the navigation column. A PIXIE header with pin and
// collapse, Home, the folder tree with counts, the Tasks block, the hashtags
// with their counts and colour dots, and the account row at the foot. Every
// folder and page row carries its own dots menu (rename, change icon on a
// folder, delete) and can be picked up with a long press to be dropped into a
// folder, between rows, or on Home. Rendering only: the model, the current
// scope and the callbacks come from ui/app/nav-render.
import { createIcon } from '../icons.mjs';
import { rowsSignature, windowLimit, windowSentinel } from '../windowed-list.mjs';
import { enableSidebarDrag } from './sidebar-drag.mjs';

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
  // Pinned means pinned: collapse waits until the pin is lifted.
  collapse.disabled = Boolean(nav.pinned);
  collapse.setAttribute('aria-label', nav.pinned
    ? 'Sidebar is pinned open' : 'Collapse the sidebar');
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
  // The chevron folds the subtree without changing the scope.
  const folded = Boolean(nav.collapsed?.[row.id]);
  if (row.kind === 'folder' && row.hasChildren) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'sb-tree-toggle';
    if (folded) toggle.classList.add('is-folded');
    toggle.setAttribute('aria-expanded', String(!folded));
    toggle.setAttribute('aria-label',
      `${folded ? 'Expand' : 'Collapse'} ${row.name}`);
    toggle.append(glyph('chevron'));
    toggle.addEventListener('click', () => handlers.onToggleFolder(row.id));
    holder.append(toggle);
  } else {
    const spacer = document.createElement('span');
    spacer.className = 'sb-tree-spacer';
    holder.append(spacer);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sb-row';
  button.dataset.scope = row.id;
  button.dataset.kind = row.kind;
  button.setAttribute('aria-label', row.name);
  if (row.kind === 'folder') button.draggable = true;
  if (scope.kind === 'folder' && scope.id === row.id) button.classList.add('is-active');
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

// Initials from the signed-in identity (name, then mailbox); unknown
// identity gets a neutral person glyph, never invented initials.
function avatarNode(account) {
  const avatar = document.createElement('span');
  avatar.className = 'sb-avatar';
  const name = String(account?.name ?? '').trim();
  const email = String(account?.email ?? '').trim();
  const words = name.split(/\s+/).filter(Boolean);
  let initials = '';
  if (words.length >= 2) initials = `${words[0][0]}${words[words.length - 1][0]}`;
  else if (words.length === 1) initials = words[0].slice(0, 2);
  else if (email) {
    const local = email.split('@')[0].split(/[._-]+/).filter(Boolean);
    initials = local.length >= 2 ? `${local[0][0]}${local[1][0]}`
      : (local[0] ?? '').slice(0, 2);
  }
  if (initials) avatar.textContent = initials.toUpperCase();
  else avatar.append(glyph('user'));
  return avatar;
}

function footRow(handlers, account) {
  const foot = document.createElement('div');
  foot.className = 'sb-foot';
  const user = document.createElement('button');
  user.type = 'button';
  user.className = 'sb-user';
  user.setAttribute('aria-label', 'Account');
  const accountName = document.createElement('span');
  accountName.className = 'sb-name';
  accountName.textContent = String(account?.name ?? '').trim()
    || String(account?.email ?? '').trim() || 'Account';
  user.append(avatarNode(account), accountName);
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
  model, nav, scope, editingId, iconPicker, iconPickerId, account = null,
  sync = null,
}, handlers) {
  if (!container) return;
  const args = {
    model, nav, scope, editingId, iconPicker, iconPickerId, account, sync,
  };
  const rerender = () => renderSidebar(container, args, handlers);
  // A collapsed folder hides its subtree; its own row and count stay.
  // Windowing applies to the visible rows, so collapse and reveal
  // compose instead of fighting over hidden rows.
  const visibleRows = [];
  let hiddenBelow = null;
  for (const row of model.folderRows) {
    if (hiddenBelow !== null && (row.depth ?? 0) > hiddenBelow) continue;
    hiddenBelow = null;
    visibleRows.push(row);
    if (row.kind === 'folder' && nav.collapsed?.[row.id]) {
      hiddenBelow = row.depth ?? 0;
    }
  }
  const anchorId = editingId ?? iconPickerId ?? nav.menuId
    ?? (scope.kind === 'folder' ? scope.id : null);
  const folderLimit = windowLimit(
    container, 'sidebar-folders', 'sidebar-folders', visibleRows.length, {
      ensureIndex: visibleRows.findIndex((row) => row.id === anchorId),
      rerender,
    });
  const hashtagLimit = windowLimit(
    container, 'sidebar-hashtags', 'sidebar-hashtags', model.hashtags.length, {
      ensureIndex: model.hashtags.findIndex((tag) => tag.id === scope.id),
      rerender,
    });
  const signature = [
    rowsSignature(model.folderRows, (row) => [
      row.id, row.name, row.icon ?? '', row.count ?? '', row.kind,
      row.depth ?? 0, row.hasChildren ? 'kids' : '', row.parentId ?? '',
    ].join('\u0001')),
    rowsSignature(model.hashtags, (tag) => [
      tag.id, tag.name, tag.color ?? '', tag.count,
    ].join('\u0001')),
    model.homeCount, model.taskCount, scope.kind, scope.id ?? '',
    nav.menuId ?? '', nav.pinned ? 'pinned' : '',
    rowsSignature(Object.entries(nav.collapsed ?? {}).sort(),
      ([id, folded]) => `${id}:${folded ? 1 : 0}`),
    editingId ?? '', iconPickerId ?? '', folderLimit, hashtagLimit,
    account?.name ?? '', account?.email ?? '',
  ].join('|');
  if (container.dataset.signature === signature) {
    // Sync state changes far more often than the tree; update its line in
    // place so a sync render never rebuilds the row holding focus.
    const line = container.querySelector('.sb-sync');
    if (line && sync) {
      if (line.textContent !== sync.text) line.textContent = sync.text;
      line.dataset.syncKind = sync.kind ?? 'checking';
    }
    return;
  }
  container.dataset.signature = signature;
  const active = document.activeElement;
  const focusedRow = active && container.contains?.(active)
    ? active.closest?.('.sb-tree, .sb-row') : null;
  const focusMark = focusedRow ? {
    scope: focusedRow.dataset?.scope
      ?? focusedRow.querySelector?.('.sb-row')?.dataset?.scope ?? null,
    className: active.className,
    value: active.tagName === 'INPUT' ? active.value : null,
  } : null;
  const list = document.createElement('div');
  list.className = 'sb-list';
  list.append(homeRow(model, scope, handlers.onSelect, handlers.onDrop));
  list.append(labelRow('Folders', 'Add a folder', handlers.onAddFolder));
  if (!visibleRows.length) {
    list.append(named('sb-empty', 'No folders yet.'));
  }
  for (const row of visibleRows.slice(0, folderLimit)) {
    list.append(rowItem(row, { scope, nav, editingId, iconPicker, iconPickerId }, handlers));
  }
  if (folderLimit < visibleRows.length) {
    list.append(windowSentinel(container, 'sidebar-folders', {
      shown: folderLimit, total: visibleRows.length, label: 'folders',
    }));
  }
  const gap = document.createElement('span');
  gap.className = 'sb-gap';
  list.append(gap);
  list.append(tasksRow(model, scope, handlers.onSelect));
  list.append(labelRow('Hashtags', 'Add a hashtag', handlers.onAddTag));
  if (!model.hashtags.length) {
    list.append(named('sb-empty', 'No hashtags yet.'));
  }
  for (const tag of model.hashtags.slice(0, hashtagLimit)) {
    list.append(hashtagRow(tag, scope, handlers.onSelect));
  }
  if (hashtagLimit < model.hashtags.length) {
    list.append(windowSentinel(container, 'sidebar-hashtags', {
      shown: hashtagLimit, total: model.hashtags.length, label: 'hashtags',
    }));
  }
  // Live sync state, visible outside Settings, from the one derivation.
  const syncLine = document.createElement('p');
  syncLine.className = 'sb-sync';
  syncLine.setAttribute('role', 'status');
  syncLine.dataset.syncKind = sync?.kind ?? 'checking';
  syncLine.textContent = sync?.text ?? 'Checking…';
  container.replaceChildren(headRow(nav, handlers), list, syncLine,
    footRow(handlers, account));
  if (focusMark && document.activeElement === document.body) {
    const candidates = [...container.querySelectorAll('button, input')];
    const control = candidates.find((node) => node.className === focusMark.className
      && (node.dataset?.scope === focusMark.scope
        || node.closest?.('.sb-tree')?.querySelector?.('.sb-row')?.dataset?.scope === focusMark.scope
        || focusMark.scope === null));
    if (control) {
      if (focusMark.value !== null && control.tagName === 'INPUT') {
        control.value = focusMark.value;
      }
      control.focus();
    }
  }
  if (!container.dataset.drag) {
    container.dataset.drag = '1';
    enableSidebarDrag(container, handlers);
  }
}

