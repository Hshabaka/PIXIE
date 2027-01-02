// PIXIE ui/home/home-lines: the page list. One card per page: its icon, the
// name over a quiet meta line (the folder and when it was last edited), a
// tasks pill when it carries a task hashtag, and one kebab holding rename,
// tag and delete. Rendering only: the rows and the callbacks come from ui/app.
import { createIcon } from '../icons.mjs';

function lineItem(line, handlers) {
  const {
    editingId, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId, menuId, onMenu,
  } = handlers;
  const item = document.createElement('li');
  item.className = 'home-line';
  item.dataset.pageId = line.id;
  if (editingId === line.id) {
    const input = document.createElement('input');
    input.className = 'home-line-input';
    input.type = 'text';
    input.value = line.text;
    input.setAttribute('aria-label', 'Edit page name');
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); onRename(line.id, input.value); }
      if (event.key === 'Escape') { event.preventDefault(); onRename(line.id, null); }
    });
    item.append(input);
    queueMicrotask(() => { input.focus(); input.select(); });
    return item;
  }
  item.addEventListener('click', (event) => {
    if (event.target.closest('.home-line-menu, .home-line-menu-list, .home-line-actions, .home-line-tag-picker')) return;
    handlers.onOpen?.(line.id);
  });
  const lead = document.createElement('span');
  lead.className = 'home-line-lead';
  lead.append(createIcon(line.icon || 'doc'));
  const main = document.createElement('span');
  main.className = 'home-line-main';
  const name = document.createElement('span');
  name.className = 'home-line-text';
  name.textContent = line.text;
  main.append(name);
  if (line.meta) {
    const meta = document.createElement('span');
    meta.className = 'home-line-meta';
    meta.textContent = line.meta;
    main.append(meta);
  }
  const actions = document.createElement('span');
  actions.className = 'home-line-actions';
  if (line.tasks) {
    const pill = document.createElement('span');
    pill.className = 'home-line-pill';
    pill.textContent = `${line.tasks} task${line.tasks === 1 ? '' : 's'}`;
    actions.append(pill);
  }
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'home-line-menu';
  menu.dataset.lineMenu = line.id;
  menu.setAttribute('aria-label', `Page actions for ${line.text}`);
  menu.setAttribute('aria-expanded', String(menuId === line.id));
  menu.append(createIcon('more'));
  menu.addEventListener('click', () => onMenu(line.id));
  actions.append(menu);
  item.append(lead, main, actions);
  if (menuId === line.id) {
    const list = document.createElement('span');
    list.className = 'home-line-menu-list';
    const rename = document.createElement('button');
    rename.type = 'button';
    rename.className = 'home-line-menu-item home-line-edit';
    rename.textContent = 'Rename';
    rename.addEventListener('click', () => onEdit(line.id));
    const tagButton = document.createElement('button');
    tagButton.type = 'button';
    tagButton.className = 'home-line-menu-item';
    tagButton.textContent = 'Tag';
    tagButton.addEventListener('click', () => onTag(line.id));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'home-line-menu-item home-line-delete';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => onDelete(line.id));
    list.append(rename, tagButton, remove);
    item.append(list);
  }
  if (tagPickerLineId === line.id && tagPicker) {
    const holder = document.createElement('span');
    holder.className = 'home-line-tag-picker';
    holder.append(tagPicker.element);
    item.append(holder);
  }
  return item;
}

export function renderHomeLines(container, lines, {
  editingId, onOpen, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId, menuId, onMenu,
}) {
  const signature = JSON.stringify([lines, editingId, tagPickerLineId, menuId]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!lines.length) {
    const empty = document.createElement('li');
    empty.className = 'home-empty';
    empty.textContent = 'No pages yet. Name one below and press Enter.';
    container.replaceChildren(empty);
    return;
  }
  const list = document.createDocumentFragment();
  for (const line of lines) {
    list.append(lineItem(line, {
      editingId, onOpen, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId, menuId, onMenu,
    }));
  }
  container.replaceChildren(list);
  // Opened after the nodes are in the document, so focus lands on a live
  // option and the button's expanded state matches what is on screen.
  if (tagPickerLineId && tagPicker) tagPicker.open();
}
