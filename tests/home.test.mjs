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
  assert.equal((theme.match(/--tag-color: var\(--pixie-tag-/g) ?? []).length, 18,
    'tag color mapped once per token for dot/pill/toggle');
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

test('every tag icon and colour the picker offers is a registered token', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const source = read('ui/app/settings-tags-render.mjs');
  const list = (name) => {
    const block = source.slice(source.indexOf(`export const ${name} = Object.freeze([`));
    const body = block.slice(0, block.indexOf(']'));
    return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  };
  const icons = list('TAG_ICONS');
  const colors = list('TAG_COLORS');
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
