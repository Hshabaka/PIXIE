// PIXIE tests: Home list model, the page a typed line becomes, and the Theme
// rules that own the list's look. Outline model/action tests stay because the
// delete path still plans through them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homeLines, lineFromText, createLinePage, pageBodyText, pageWithBodyText } from '../features/pages/home-lines.mjs';
import { assertRegisteredVisualTokens } from '../core/visual-tokens.mjs';

const page = (id, extra = {}) => ({
  id, title: id, lines: [], tags: [], parentId: null, order: 0,
  deleted: false, ...extra,
});

test('home lines: live pages only, in stored order, one flat row each', () => {
  const pages = [
    page('b', { order: 2, title: 'Second line', tags: ['tag-work'] }),
    page('a', { order: 1, title: 'First line', parentId: 'missing-parent' }),
    page('c', { order: 3, parentId: 'a' }),
    page('gone', { order: 4, deleted: true }),
  ];
  // A line carries its own tag ids; the tag's name and colour are the
  // definition's job, resolved where the list is drawn.
  assert.deepEqual(homeLines(pages), [
    { id: 'a', text: 'First line', tags: [] },
    { id: 'b', text: 'Second line', tags: ['tag-work'] },
    { id: 'c', text: 'c', tags: [] },
  ]);
  assert.deepEqual(homeLines(null), []);
});

test('a typed line becomes a page whose first line is the typed words', () => {
  assert.equal(lineFromText('   '), null);
  assert.equal(lineFromText(''), null);
  assert.deepEqual(lineFromText('  buy milk  '), { title: 'buy milk', lines: ['buy milk'] });
  const built = createLinePage({ id: 'page-new', text: ' call mum ', order: 3 });
  assert.equal(built.id, 'page-new');
  assert.equal(built.title, 'call mum');
  assert.deepEqual(built.lines, ['call mum']);
  assert.equal(built.order, 3);
  assert.equal(built.deleted, false);
  assert.equal(createLinePage({ id: 'page-empty', text: '  ' }), null);
});

test('home markup is one list and one input row, with no outline left', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(index.includes('id="home-lines"'));
  assert.ok(index.includes('id="home-input"'));
  assert.ok(index.includes('id="home-new-line"'));
  for (const gone of ['id="home-outline"', 'id="focused-editor"', 'id="focused-page-bar"',
      'id="page-text"', 'id="page-date"', 'id="page-reminder"']) {
    assert.ok(!index.includes(gone), gone);
  }
  const theme = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
  for (const rule of ['.home-lines', '.home-line', '.home-line-edit', '.home-line-delete',
      '.home-line-input', '.home-input-field']) {
    assert.ok(theme.includes(rule), rule);
  }
  assert.doesNotMatch(theme, /^\.outline-/m, 'no outline rule survives');
  assert.doesNotMatch(theme, /^\.focused-/m, 'no focused editor rule survives');
});

test('home modules hold no visual values', () => {
  for (const file of ['ui/home/home-lines.mjs', 'ui/app/home-actions.mjs',
      'ui/app/home-render.mjs']) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?px\b|style\s*=/, file);
  }
});

test('design division: icons single-sourced, panels styled, tokens decoupled', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.match(read('ui/home/home-lines.mjs'), /from '\.\.\/icons\.mjs'/,
    'Home list uses ui/icons.mjs, never its own shapes');
  assert.doesNotMatch(read('index.html'), /<svg/, 'no inline icon shapes in index');
  const theme = read('theme/pixie-theme.css');
  assert.match(theme, /^\.conflict-panel \{/m,
    'quarantine and conflict panels share styled class');
  assert.doesNotMatch(theme, /tag-assign|test-inputs|relation-inputs/,
    'dead/stale editor classes removed');
  assert.equal((theme.match(/--tag-color: var\(--pixie-tag-/g) ?? []).length, 17,
    'tag color mapped once per stored token for dot/pill/toggle');
  assert.match(theme, /\[data-tag-color="accent"\] \{ --tag-color: var\(--pixie-accent\); \}/,
    'the accent tag colour follows the theme accent, no second copy');
});

test('settings division: one theme section, derived pills, owned controls', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const theme = read('theme/pixie-theme.css');
  assert.equal((theme.match(/^\.settings-tab \{/gm) ?? []).length, 1,
    'Settings tab styled once, no appended override block');
  assert.equal((theme.match(/--pixie-settings-rail:/g) ?? []).length, 2,
    'rail token once plus its mobile value');
  assert.doesNotMatch(theme, /settings-group|settings-toggle|settings-automatic/,
    'dead pre-parity Settings classes removed');
  const index = read('index.html');
  // One top bar for both views: the title names the view and the
  // provider dots carry connection state, so no static pill claims it.
  assert.match(index, /<h1 id="app-title" class="settings-sr">PIXIE<\/h1>/);
  assert.match(index, /id="settings-popup"[^>]*hidden/);
  for (const id of ['account-status', 'dropbox-account-status']) {
    assert.match(index, new RegExp(`id="${id}" role="status"`),
      'connection state is a live status line, never a static pill');
  }
  const status = read('ui/app/status.mjs');
  // The header user button and its provider dots are gone; connection
  // state is the two live status lines in Settings, asserted above.
  assert.doesNotMatch(status, /userDots/);
  assert.doesNotMatch(read('index.html'), /id="open-settings"|id="toggle-sidebar"/);
  assert.match(status, /el\['settings-popup'\]\.hidden = !settingsOpen/);
  const render = read('ui/app/settings-render.mjs');
  assert.match(render, /renderDeletedPages\(el\['deleted-list'\]/);
  assert.match(render, /previousElementSibling[\s\S]*?'On' : 'Off'/);
  assert.doesNotMatch(render, /automationSummary|deletedSummary|tagSummary/,
    'no descriptive summaries computed then discarded');
  const home = read('ui/app/home-render.mjs');
  assert.doesNotMatch(home, /renderDeletedPages|deletedPageRows|el\.snapshot\.disabled|el\['dropbox-connect'\]\.disabled/,
    'Home render does not own Settings controls or Deleted list');
  assert.doesNotMatch(read('features/settings/settings-model.mjs'),
    /settingsSections\(state|void state/,
    'section registry takes no fake state input');
});

test('every tag icon and colour the picker offers is a registered token', async () => {
  const { TAG_COLORS: colors, TAG_ICONS: icons } = await import('../features/theme/theme-model.mjs');
  assert.equal(icons.length, 33, 'every icon the picker offers');
  assert.equal(colors.length, 18, 'every colour the picker offers');
  // Saving a tag runs these two assertions; an option the registry does not
  // know would fail here, not in his hands.
  const fail = (message) => { throw new Error(message); };
  for (const icon of icons) assert.doesNotThrow(() => assertRegisteredVisualTokens({ icon }, fail));
  for (const color of colors) assert.doesNotThrow(() => assertRegisteredVisualTokens({ color }, fail));
  for (const icon of icons) {
    assert.doesNotThrow(() => assertRegisteredVisualTokens({ icon, color: colors[0] }, fail));
  }
});


test('page body text round-trips without touching the title line', () => {
  const original = page('p1', { title: 'Notes', lines: ['Notes', 'old body'] });
  assert.equal(pageBodyText(original), 'old body');
  const edited = pageWithBodyText(original, 'first\nsecond');
  assert.deepEqual(edited.lines, ['Notes', 'first', 'second']);
  assert.equal(pageBodyText(edited), 'first\nsecond');
  assert.deepEqual(pageWithBodyText(edited, '').lines, ['Notes']);
});

test('a typed line keeps its creation scope: folder parent or hashtag', () => {
  const inFolder = createLinePage({
    id: 'page-scoped', text: 'Inside', order: 1, parentId: 'page-folder',
  });
  assert.equal(inFolder.parentId, 'page-folder');
  const tagged = createLinePage({
    id: 'page-tagged', text: 'Tagged', order: 2, tags: ['tag-a', 'tag-b'],
  });
  assert.deepEqual(tagged.tags, ['tag-a', 'tag-b']);
  assert.equal(tagged.parentId, null);
});

test('rename composition never deletes a first line that is not the title', () => {
  const original = page('p2', {
    title: 'Old title', lines: ['own first words', 'body'],
  });
  assert.equal(pageBodyText(original), 'own first words\nbody');
  const renamed = pageWithBodyText(
    { ...original, title: 'New title' }, pageBodyText(original));
  assert.deepEqual(renamed.lines,
    ['New title', 'own first words', 'body']);
  const titleFirst = page('p3', { title: 'Old', lines: ['Old', 'body'] });
  assert.deepEqual(
    pageWithBodyText({ ...titleFirst, title: 'New' }, pageBodyText(titleFirst)).lines,
    ['New', 'body'], 'a title first line is the one line rename replaces');
});

test('legacy and emoji icons render instead of crashing the list', async () => {
  const node = () => ({
    children: [], attributes: {}, className: '', textContent: '',
    classList: { add() {} },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(...kids) { this.children.push(...kids); },
  });
  globalThis.document = {
    createElement: () => node(),
    createElementNS: () => node(),
  };
  try {
    const { createIcon } = await import('../ui/icons.mjs');
    const emoji = createIcon('\u{1F680}');
    assert.equal(emoji.textContent, '\u{1F680}');
    assert.equal(emoji.className, 'icon-symbol');
    const legacy = createIcon('old icon');
    assert.ok(legacy.children.length > 0, 'unknown token falls back to a shape');
    assert.doesNotThrow(() => createIcon(null));
    assert.doesNotThrow(() => createIcon(undefined));
    assert.doesNotThrow(() => createIcon(''));
  } finally {
    delete globalThis.document;
  }
});

// Minimal DOM sufficient for the list/page renderers: enough to
// count drawn rows at scale and drive sentinel, keyboard and field
// events without a browser. The browser E2E covers the real DOM.
function fakeDom() {
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parent = null;
      this.dataset = {};
      this.attributes = {};
      this.listeners = {};
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.style = { setProperty() {} };
      const self = this;
      this.classList = {
        add(...names) {
          const set = new Set(self.className.split(/\s+/).filter(Boolean));
          names.forEach((name) => set.add(name));
          self.className = [...set].join(' ');
        },
        remove(...names) {
          self.className = self.className.split(/\s+/)
            .filter((name) => name && !names.includes(name)).join(' ');
        },
        contains(name) { return self.className.split(/\s+/).includes(name); },
        toggle(name, force) {
          if (force) this.add(name); else this.remove(name);
        },
      };
    }

    append(...kids) {
      for (const kid of kids.flat()) {
        if (kid === null || kid === undefined) continue;
        if (kid.isFragment) { this.append(...kid.children); continue; }
        kid.parent = this;
        this.children.push(kid);
      }
    }

    replaceChildren(...kids) {
      this.children = [];
      this.append(...kids);
      if (document.activeElement
        && !document.body.contains(document.activeElement)) {
        document.activeElement = document.body;
      }
    }

    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    dispatch(type, event = {}) {
      const evt = {
        target: this, preventDefault() {}, stopPropagation() {}, ...event,
      };
      for (const fn of this.listeners[type] ?? []) fn(evt);
      return evt;
    }

    focus() { document.activeElement = this; }
    select() {}
    contains(node) {
      for (let cur = node; cur; cur = cur.parent) if (cur === this) return true;
      return false;
    }

    matchesOne(selector) {
      const sel = selector.trim();
      if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      return this.tagName === sel.toUpperCase();
    }

    matches(selector) {
      return selector.split(',').some((sel) => this.matchesOne(sel));
    }

    closest(selector) {
      for (let cur = this; cur; cur = cur.parent) {
        if (cur.matches?.(selector)) return cur;
      }
      return null;
    }

    querySelectorAll(selector) {
      const found = [];
      const walk = (node) => {
        for (const kid of node.children) {
          if (kid.matches(selector)) found.push(kid);
          walk(kid);
        }
      };
      walk(this);
      return found;
    }

    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  }
  const body = new Node('body');
  const document = {
    body,
    activeElement: body,
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    createTextNode: (text) => {
      const node = new Node('#text');
      node.textContent = text;
      return node;
    },
    createDocumentFragment: () => {
      const node = new Node('#fragment');
      node.isFragment = true;
      return node;
    },
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    querySelector: (selector) => body.querySelector(selector),
  };
  return { document, Node };
}

async function withFakeDom(fn) {
  const { document } = fakeDom();
  const observers = [];
  globalThis.document = document;
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(node) { this.node = node; }
    disconnect() { this.disconnected = true; }
    intersect() { this.callback([{ isIntersecting: true }]); }
  };
  try {
    return await fn(document, observers);
  } finally {
    delete globalThis.document;
    delete globalThis.IntersectionObserver;
  }
}

test('windowed lists: 5000 rows draw one bounded window, sentinel and arrows reveal', async () => {
  await withFakeDom(async (document, observers) => {
    const { renderHomeLines } = await import('../ui/home/home-lines.mjs');
    const { renderHashtagList } = await import('../ui/nav/hashtag-list.mjs');
    const { renderSidebar } = await import('../ui/nav/sidebar.mjs');
    const handlers = {
      onOpen() {}, onEdit() {}, onDelete() {}, onRename() {}, onTag() {},
      onMenu() {}, onToggleDone() {},
    };
    const lines = Array.from({ length: 5000 }, (_, i) => ({
      id: `page-${i}`, text: `Page ${i}`, tags: [], tagNames: [],
    }));
    const container = document.createElement('ul');
    document.body.append(container);
    renderHomeLines(container, lines, { ...handlers, windowKey: 'home::' });
    assert.equal(container.querySelectorAll('.home-line').length, 80,
      'initial DOM is bounded at 5000 pages');
    const sentinel = container.querySelector('.window-sentinel');
    assert.match(sentinel.textContent, /80 of 5000/);
    observers.at(-1).intersect();
    assert.equal(container.querySelectorAll('.home-line').length, 160,
      'scrolling the sentinel into view reveals the next chunk');
    // ArrowDown on the last drawn row reveals and focuses the next.
    const opens = container.querySelectorAll('.home-line-open');
    opens.at(-1).focus();
    opens.at(-1).dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(container.querySelectorAll('.home-line').length, 240);
    assert.equal(document.activeElement.getAttribute('aria-label'), 'Open Page 160');
    // A new list identity (search/scope) starts at the first window.
    renderHomeLines(container, lines, { ...handlers, windowKey: 'home::query' });
    assert.equal(container.querySelectorAll('.home-line').length, 80);
    // An open menu anchors its row inside the window.
    renderHomeLines(container, lines, {
      ...handlers, windowKey: 'home::query', menuId: 'page-200',
    });
    assert.ok(container.querySelectorAll('.home-line').length >= 201);
    assert.ok(container.querySelector('.home-line-menu-list'),
      'menu drawn for its anchored row');

    const tagContainer = document.createElement('ul');
    document.body.append(tagContainer);
    const hashtags = Array.from({ length: 5000 }, (_, i) => ({
      id: `tag-${i}`, name: `tag${i}`, color: null, count: i,
    }));
    renderHashtagList(tagContainer, { hashtags, selectedId: null }, () => {});
    assert.equal(tagContainer.querySelectorAll('.sb-row').length, 80);
    tagContainer.querySelector('.window-sentinel').dispatch('click');
    assert.equal(tagContainer.querySelectorAll('.sb-row').length, 160,
      'sentinel button reveals from the keyboard/touch too');

    const sidebar = document.createElement('div');
    document.body.append(sidebar);
    const folderRows = Array.from({ length: 5000 }, (_, i) => ({
      id: `folder-${i}`, name: `Folder ${i}`, icon: 'book', count: 1,
      kind: 'folder', depth: 0, hasChildren: false,
    }));
    const model = {
      folderRows, hashtags, homeCount: 5000, taskCount: 0,
    };
    const navHandlers = {
      onSelect() {}, onOpen() {}, onMenu() {}, onRename() {}, onIcon() {},
      onDelete() {}, onRenameDone() {}, onToggleFolder() {}, onDrop() {},
      onAddFolder() {}, onAddTag() {}, onPin() {}, onCollapse() {},
      onUser() {}, onTheme() {}, onDragEnd() {},
    };
    renderSidebar(sidebar, {
      model, nav: { menuId: null, pinned: false, collapsed: {} },
      scope: { kind: 'home', id: null }, editingId: null,
      iconPicker: null, iconPickerId: null,
    }, navHandlers);
    assert.equal(sidebar.querySelectorAll('.sb-tree').length, 80,
      'sidebar folders bounded at 5000');
    assert.equal(sidebar.querySelectorAll('.window-sentinel').length, 2,
      'one sentinel per sidebar section');
    assert.ok(sidebar.querySelectorAll('button').length < 300,
      'total sidebar DOM stays bounded');
    // Collapse still hides a subtree inside the window.
    const treeRows = [
      { id: 'f1', name: 'F1', icon: 'book', count: 2, kind: 'folder', depth: 0, hasChildren: true },
      { id: 'p1', name: 'P1', icon: 'doc', count: 0, kind: 'page', depth: 1, hasChildren: false, parentId: 'f1' },
      { id: 'f2', name: 'F2', icon: 'book', count: 0, kind: 'folder', depth: 0, hasChildren: false },
    ];
    renderSidebar(sidebar, {
      model: { ...model, folderRows: treeRows, hashtags: [] },
      nav: { menuId: null, pinned: false, collapsed: { f1: true } },
      scope: { kind: 'home', id: null }, editingId: null,
      iconPicker: null, iconPickerId: null,
    }, navHandlers);
    assert.equal(sidebar.querySelectorAll('.sb-tree').length, 2,
      'collapsed subtree stays hidden');
  });
  for (const file of ['ui/home/home-lines.mjs', 'ui/nav/sidebar.mjs',
    'ui/nav/hashtag-list.mjs']) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(!text.includes('JSON.stringify'),
      `${file} signature never stringifies the whole list`);
  }
});

test('page view: tag-defined inputs generate, save, and keep focus and orphans', async () => {
  await withFakeDom(async (document) => {
    const { renderPageView } = await import('../ui/home/page-view.mjs');
    const container = document.createElement('section');
    for (const id of ['page-title', 'page-created', 'page-tags', 'page-body',
      'page-back', 'page-done', 'page-fields', 'page-children',
      'page-child-form']) {
      const node = document.createElement(id === 'page-title' ? 'input' : 'div');
      node.id = id;
      container.append(node);
    }
    document.body.append(container);
    const page = {
      id: 'page-1', title: 'Plan', lines: ['Plan'], tags: ['tag-work'],
      date: null, editedAt: null, taskDone: false,
      fieldValues: {
        'tag-work': {
          'field-cost': 12, 'field-done': true, 'field-removed': 'kept',
        },
      },
    };
    const tags = [{
      id: 'tag-work', name: 'Work', color: null,
      fields: [
        { id: 'field-note', name: 'Note', type: 'text' },
        { id: 'field-cost', name: 'Cost', type: 'number' },
        { id: 'field-due', name: 'Due', type: 'date' },
        { id: 'field-ref', name: 'Reference', type: 'link' },
        { id: 'field-done', name: 'Checked', type: 'checkbox' },
      ],
    }];
    const saved = [];
    const args = {
      page, tags, children: [], isTask: false,
      onBack() {}, onOpenChild() {}, onAddChild() {}, onToggleDone() {},
      onFieldValue: (tagId, field, value) => saved.push([tagId, field.id, value]),
    };
    renderPageView(container, args);
    const inputs = container.querySelector('#page-fields')
      .querySelectorAll('input');
    assert.deepEqual(inputs.map((input) => input.type),
      ['text', 'number', 'date', 'text', 'checkbox', 'text']);
    assert.equal(inputs[1].value, '12');
    assert.equal(inputs[4].checked, true);
    assert.equal(inputs[5].value, 'kept',
      'value of a removed field stays visible');
    assert.equal(inputs[5].disabled, true, 'orphan value is read-only');
    inputs[0].value = 'hello';
    inputs[0].dispatch('change');
    inputs[4].checked = false;
    inputs[4].dispatch('change');
    assert.deepEqual(saved, [
      ['tag-work', 'field-note', 'hello'],
      ['tag-work', 'field-done', false],
    ]);
    // Same definitions/values: the input nodes are not rebuilt, so
    // focus and typing survive an unrelated render.
    inputs[0].focus();
    renderPageView(container, args);
    assert.equal(container.querySelector('#page-fields')
      .querySelectorAll('input')[0], inputs[0]);
    assert.equal(document.activeElement, inputs[0]);
  });
});
