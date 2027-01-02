// PIXIE ui/home/home-lines: the page list. One card per page: its icon, the
// name over a quiet meta line (the folder and when it was last edited), a
// tasks pill when it carries a task hashtag, and one kebab holding rename,
// tag and delete. Rendering only: the rows and the callbacks come from ui/app.
import { createIcon } from '../icons.mjs';
import {
  revealWindow, rowsSignature, windowLimit, windowSentinel,
} from '../windowed-list.mjs';

function lineItem(line, handlers) {
  const {
    editingId, onEdit, onDelete, onRename, onTag, tagPicker, tagPickerLineId, menuId, onMenu,
    onToggleDone, onArrowBeyond,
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
  // The name block is a real button, so a page opens from the keyboard
  // (Tab to it, Enter or Space) and arrow keys walk the list.
  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'home-line-main home-line-open';
  main.setAttribute('aria-label', `Open ${line.text}`);
  main.addEventListener('click', () => handlers.onOpen?.(line.id));
  main.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...document.querySelectorAll('.home-line-open')];
    const next = rows[rows.indexOf(main) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { event.preventDefault(); next.focus(); }
    else if (event.key === 'ArrowDown' && onArrowBeyond?.()) {
      // The next row is outside the drawn window: revealing it is
      // part of the same keypress, and focus lands on that row.
      event.preventDefault();
    }
  });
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
  if (line.tagNames?.length) {
    const chips = document.createElement('span');
    chips.className = 'home-line-tags';
    for (const tag of line.tagNames) {
      const chip = document.createElement('span');
      chip.className = 'home-line-tag';
      chip.textContent = `#${String(tag.name).replace(/^#/, '')}`;
      if (tag.color) chip.dataset.tagColor = tag.color;
      chips.append(chip);
    }
    main.append(chips);
  }
  const actions = document.createElement('span');
  actions.className = 'home-line-actions';
  if (line.isTask) {
    const pill = document.createElement('span');
    pill.className = 'home-line-pill';
    pill.textContent = line.taskDone ? 'Done' : 'Task';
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
    list.append(rename, tagButton);
    if (line.isTask && onToggleDone) {
      const done = document.createElement('button');
      done.type = 'button';
      done.className = 'home-line-menu-item home-line-done';
      done.textContent = line.taskDone ? 'Reopen' : 'Mark done';
      done.addEventListener('click', () => onToggleDone(line.id));
      list.append(done);
    }
    list.append(remove);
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
  onToggleDone, windowKey = 'home',
}) {
  const handlers = {
    editingId, onOpen, onEdit, onDelete, onRename, onTag, tagPicker,
    tagPickerLineId, menuId, onMenu, onToggleDone, windowKey,
  };
  // The editing row, open menu and open tag picker anchor inside
  // their row, so the window always widens to draw that row.
  const anchorId = editingId ?? tagPickerLineId ?? menuId;
  const anchorIndex = anchorId
    ? lines.findIndex((line) => line.id === anchorId) : -1;
  const limit = windowLimit(container, 'home', windowKey, lines.length, {
    ensureIndex: anchorIndex,
    rerender: () => renderHomeLines(container, lines, handlers),
  });
  const signature = [
    rowsSignature(lines, (line) => [
      line.id, line.text, line.meta ?? '', line.icon ?? '',
      line.isTask ? 'task' : '', line.taskDone ? 'done' : '',
      (line.tagNames ?? []).map((tag) => `${tag.name}:${tag.color ?? ''}`).join(','),
    ].join('\u0001')),
    editingId ?? '', tagPickerLineId ?? '', menuId ?? '', limit,
    container.dataset.emptyText ?? '',
  ].join('|');
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  if (!lines.length) {
    const empty = document.createElement('li');
    empty.className = 'home-empty';
    empty.textContent = container.dataset.emptyText
      || 'No pages yet. Name one below and press Enter.';
    container.replaceChildren(empty);
    return;
  }
  // A rebuild must not drop keyboard focus to the body: remember
  // which row and control held it and restore the same control.
  const active = document.activeElement;
  const focusedRow = active && container.contains?.(active)
    ? active.closest?.('.home-line') : null;
  const focusMark = focusedRow && !editingId && !tagPickerLineId
    ? { pageId: focusedRow.dataset.pageId, className: active.className }
    : null;
  const list = document.createDocumentFragment();
  for (const line of lines.slice(0, limit)) {
    list.append(lineItem(line, {
      ...handlers,
      onArrowBeyond: () => {
        if (limit >= lines.length) return false;
        revealWindow(container, 'home');
        container.querySelectorAll('.home-line-open')[limit]?.focus();
        return true;
      },
    }));
  }
  if (limit < lines.length) {
    const sentinel = document.createElement('li');
    sentinel.className = 'home-empty';
    sentinel.append(windowSentinel(container, 'home', {
      shown: limit, total: lines.length, label: 'pages',
    }));
    list.append(sentinel);
  }
  container.replaceChildren(list);
  if (focusMark && document.activeElement === document.body) {
    const row = [...container.querySelectorAll('.home-line')]
      .find((node) => node.dataset.pageId === focusMark.pageId);
    const control = row && [...row.querySelectorAll('button, input')]
      .find((node) => node.className === focusMark.className);
    control?.focus();
  }
  // Opened after the nodes are in the document, so focus lands on a
  // live option and the button's expanded state matches the screen.
  if (tagPickerLineId && tagPicker) tagPicker.open();
}
