// PIXIE ui/tags/tag-editor: a tag own properties: name, colour, icon, task
// A tag's own properties: its name, its colour and the icon it may wear. The tag
// is a definition, so this writes the definition the row and every dot carrying
// it read - the pages do not change, only what their label says and looks like.
import { COPY, MARKS } from '../copy.mjs';
import { createIcon } from '../icons.mjs';
import { TAG_PREFIX } from '../../features/graph/graph-edges.mjs';
import { TAG_COLORS, TAG_ICONS } from '../../features/tags/tag-options.mjs';
export function openTagEditor(ctx, nodeId, { fresh = false } = {}) {
  // The picture names a tag dot `tag:<id>` so it can never be mistaken for a
  // page; the tag itself is stored under its own id.
  const tagId = String(nodeId).startsWith(TAG_PREFIX) ? String(nodeId).slice(TAG_PREFIX.length) : String(nodeId);
  const tag = ctx.state.tags.find((one) => one.id === tagId);
  if (!tag) return;
  const draft = {
    name: String(tag.name ?? '').trim(),
    color: tag.color ?? 'accent',
    icon: tag.icon ?? null,
    // His note of 1 Jan: a tag can be a task tag. The setting is what makes it
    // one, never the tag's name, and every page carrying the tag becomes a task
    // page from then on.
    task: tag.task === true,
  };
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'page-panel-input';
  nameInput.value = draft.name;
  nameInput.placeholder = COPY.shell.tagEditor.name;
  nameInput.autocomplete = 'off';
  nameInput.addEventListener('input', () => { draft.name = nameInput.value; });

  // His note of 30 Dec: every swatch and every icon laid out at once does not
  // fit a phone. So each of the two is a button that says what is chosen now,
  // and a six-column panel that opens under it - one tap to see the choices,
  // one tap to take one.
  const pickers = [];
  function pickerField({ label, title, options, value, render, onPick }) {
    const wrap = document.createElement('div');
    wrap.className = 'page-panel-picker';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-panel-picker-value';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', `${title}: ${label(value)}`);
    const panel = document.createElement('div');
    panel.className = 'page-panel-picker-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'listbox');
    panel.setAttribute('aria-label', title);
    const cells = options.map((option) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'page-panel-picker-cell';
      cell.setAttribute('role', 'option');
      cell.dataset.value = option.key ?? '';
      cell.append(...render(option));
      cell.addEventListener('click', () => {
        choose(option.key);
        close();
      });
      panel.append(cell);
      return { cell, option };
    });
    const grid = document.createElement('div');
    grid.className = 'page-panel-picker-grid';
    for (const { cell } of cells) grid.append(cell);
    panel.append(grid);
    const paint = () => {
      button.replaceChildren(...render({ key: value(), preview: true }));
      button.setAttribute('aria-label', `${title}: ${label(value())}`);
      for (const { cell, option } of cells) {
        const on = option.key === value();
        cell.classList.toggle('is-on', on);
        cell.setAttribute('aria-selected', String(on));
      }
    };
    function choose(next) {
      onPick(next);
      paint();
    }
    function close() {
      if (panel.hidden) return;
      panel.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    }
    function open() {
      for (const other of pickers) other.close();
      // The list takes its own room under the field it belongs to, so the
      // sheet grows with it and no row has to scroll out of sight to show it.
      const row = wrap.closest('.page-panel-field') ?? wrap;
      row.after(panel);
      panel.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      panel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    button.addEventListener('click', () => { if (panel.hidden) open(); else close(); });
    paint();
    wrap.append(button, panel);
    pickers.push({ close, open, wrap });
    return wrap;
  }

  const colorPicker = pickerField({
    title: COPY.shell.tagEditor.colour,
    options: TAG_COLORS.map((color) => ({ key: color })),
    value: () => draft.color,
    label: (color) => color,
    onPick: (color) => { draft.color = color; },
    render: ({ key: color, preview = false }) => {
      const dot = document.createElement('span');
      dot.className = preview ? 'page-panel-picker-dot is-preview' : 'page-panel-picker-dot';
      dot.dataset.tagColor = color;
      if (!preview) return [dot];
      const name = document.createElement('span');
      name.textContent = color;
      return [dot, name];
    },
  });

  // Note 74: a tag can wear an icon instead of the '#'. The list is the app's
  // own glyphs with the plain '#' first, and what is saved is the icon's name -
  // the same name the picture asks the registry for.
  const iconPicker = pickerField({
    title: COPY.shell.tagEditor.icon,
    options: [{ key: null, name: COPY.common.noIcon }, ...TAG_ICONS.map((icon) => ({ key: icon, name: icon }))],
    value: () => draft.icon ?? null,
    label: (icon) => (icon ? icon : COPY.common.noIconLower),
    onPick: (icon) => { draft.icon = icon; },
    render: ({ key: icon, name, preview = false }) => {
      const glyph = icon ? createIcon(icon) : (() => {
        const mark = document.createElement('span');
        mark.textContent = MARKS.tag;
        return mark;
      })();
      if (!preview) return [glyph];
      const word = document.createElement('span');
      word.textContent = icon ?? COPY.common.noIcon;
      return [glyph, word];
    },
  });
  // A tap anywhere else in the sheet puts the open panel away, the way a
  // dropdown does.
  const closePickers = () => { for (const picker of pickers) picker.close(); };

  // The Task box under name, colour and icon. The box wears the same two greens
  // as the box on a page - quiet green for on, plain edge for off - and no tick
  // inside it, because the tick belongs beside a name, never in the box.
  const taskWrap = document.createElement('div');
  taskWrap.className = 'page-panel-task';
  const taskButton = document.createElement('button');
  taskButton.type = 'button';
  taskButton.className = 'page-panel-tick';
  taskButton.setAttribute('role', 'checkbox');
  const taskBox = document.createElement('span');
  taskBox.className = 'page-panel-tick-box';
  taskButton.append(taskBox);
  const paintTask = () => {
    taskButton.classList.toggle('is-on', draft.task);
    taskButton.setAttribute('aria-checked', String(draft.task));
    taskButton.setAttribute('aria-label', COPY.shell.tagEditor.taskLabel(draft.task));
  };
  taskButton.addEventListener('click', () => { draft.task = !draft.task; paintTask(); });
  paintTask();
  const taskHint = document.createElement('p');
  taskHint.className = 'page-panel-task-hint';
  taskHint.textContent = COPY.shell.tagEditor.taskHint;
  taskWrap.append(taskButton, taskHint);

  const { sheet } = ctx.openSheet({
    label: COPY.shell.tagEditor.label(draft.name),
    kicker: COPY.shell.tagEditor.kicker,
    endFoot: true,
    fields: [
      ctx.sheetField(COPY.shell.tagEditor.fieldName, nameInput),
      ctx.sheetField(COPY.shell.tagEditor.colour, colorPicker, { label: false }),
      ctx.sheetField(COPY.shell.tagEditor.icon, iconPicker, { label: false }),
      ctx.sheetField(COPY.shell.tagEditor.task, taskWrap, { label: false }),
    ],
    onSave: (close) => {
      closePickers();
      const name = draft.name.trim();
      if (!name) { nameInput.focus(); return; }
      ctx.state.tags = ctx.state.tags.map((one) => (one.id === tagId
        ? { ...one, name, color: draft.color, icon: draft.icon ?? null, task: draft.task }
        : one));
      close();
      ctx.draw();
      ctx.note(fresh
        ? COPY.shell.tagEditor.savedFresh
        : COPY.shell.tagEditor.saved);
    },
  });
  // A tap anywhere else in the sheet puts an open panel away, the way a
  // dropdown does.
  sheet.addEventListener('pointerdown', (event) => {
    // The open list stands in the sheet's own rows, not inside the field, so
    // it counts as part of the picker: a tap on a colour or an icon takes it.
    if (!event.target.closest?.('.page-panel-picker, .page-panel-picker-panel')) closePickers();
  });
  ctx.focusName(nameInput);
}
