// PIXIE tests: Theme model rules. Defaults, unknown values falling
// back, the zoom ladder clamping at both ends, the root attribute
// map, and the default check the reset button reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_THEME, TAG_COLORS, TAG_ICONS, THEME_ACCENTS, THEME_OPTIONS,
  THEME_SURFACES, THEME_ZOOM_STEPS, normalizeTheme, themeAttributes,
  themeIsDefault, zoomStep,
} from '../features/theme/theme-model.mjs';
import { analyzeTheme, contrastRatio } from '../tools/theme-gate.mjs';
import { ICON_NAMES } from '../ui/icons.mjs';
import { browserStorage } from '../features/local-state/local-state.mjs';

test('theme defaults are complete and frozen', () => {
  assert.deepEqual(normalizeTheme(), DEFAULT_THEME);
  assert.equal(DEFAULT_THEME.accent, 'violet');
  assert.equal(DEFAULT_THEME.zoom, 100);
});

test('unknown theme values fall back to the default', () => {
  const t = normalizeTheme({
    accent: 'neon', surface: 'glass', font: 'comic', textSize: 'huge',
    weight: 'black', spacing: 'wide', radius: 'square', density: 'huge',
    shadow: 'neon', zoom: 137, iconStroke: 'hairline', iconSize: 'giant',
  });
  assert.deepEqual(t, DEFAULT_THEME);
});

test('theme keeps valid choices and ignores a non-object', () => {
  const t = normalizeTheme({
    accent: 'rose', surface: 'black', font: 'mono', textSize: 'large',
    weight: 'medium', spacing: 'relaxed', radius: 'sharp', density: 'compact',
    shadow: 'deep', zoom: 115, iconStroke: 'bold', iconSize: 'small',
  });
  assert.equal(t.accent, 'rose');
  assert.equal(t.surface, 'black');
  assert.equal(t.zoom, 115);
  assert.deepEqual(normalizeTheme(null), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme('x'), DEFAULT_THEME);
});

test('zoom steps clamp at both ends of the ladder', () => {
  assert.equal(zoomStep({ zoom: THEME_ZOOM_STEPS[0] }, -1), THEME_ZOOM_STEPS[0]);
  assert.equal(zoomStep({ zoom: THEME_ZOOM_STEPS.at(-1) }, 1), THEME_ZOOM_STEPS.at(-1));
  assert.equal(zoomStep({ zoom: 100 }, 1), 105);
  assert.equal(zoomStep({ zoom: 100 }, -1), 95);
});

test('root attributes carry every theme choice as a string', () => {
  const attrs = themeAttributes({ accent: 'mint', zoom: 110 });
  assert.deepEqual(attrs, {
    'data-theme-accent': 'mint',
    'data-theme-surface': 'charcoal',
    'data-theme-font': 'system',
    'data-theme-text': 'default',
    'data-theme-weight': 'regular',
    'data-theme-spacing': 'normal',
    'data-theme-radius': 'soft',
    'data-theme-density': 'normal',
    'data-theme-shadow': 'soft',
    'data-theme-zoom': '110',
    'data-theme-stroke': 'regular',
    'data-theme-iconsize': 'default',
  });
  assert.ok(Object.values(attrs).every((value) => typeof value === 'string'));
});

test('themeIsDefault is true only for the default choices', () => {
  assert.equal(themeIsDefault(DEFAULT_THEME), true);
  assert.equal(themeIsDefault({ ...DEFAULT_THEME, zoom: 105 }), false);
  assert.equal(themeIsDefault({}), true);
});


const themeCss = readFileSync(new URL('../theme/pixie-theme.css', import.meta.url), 'utf8');
const gate = (css) => analyzeTheme(css, { accents: THEME_ACCENTS, surfaces: THEME_SURFACES });

test('theme gate: every accent meets WCAG AA on every surface', () => {
  assert.deepEqual(gate(themeCss), []);
  // The bright dark-surface mint on Paper white was ~1.2:1; the
  // light ramp must stay dark enough for text/icon/focus.
  assert.ok(contrastRatio('#13734d', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#6ee7b7', '#ffffff') < 4.5);
});

test('theme gate: seeded contrast, dead-token and density failures fire', () => {
  const bright = themeCss.replace('--pixie-accent-mint: #13734d', '--pixie-accent-mint: #6ee7b7');
  assert.ok(gate(bright).some((p) => p.includes('accent mint') && p.includes('paper')));
  const dead = themeCss.replace('--pixie-radius:', '--pixie-unused-token: 1rem;\n  --pixie-radius:');
  assert.ok(gate(dead).some((p) => p.includes('--pixie-unused-token')));
  const flat = themeCss.replace('--pixie-row-pad-y: 0.3125rem', '--pixie-row-pad-y: 0.5rem');
  assert.ok(gate(flat).some((p) => p.includes('density')));
  const swatch = themeCss.replace(
    '[data-theme-swatch="mint"] { --tag-color: var(--pixie-accent-mint); }',
    '[data-theme-swatch="mint"] { --tag-color: #6ee7b7; }');
  assert.ok(gate(swatch).some((p) => p.includes('swatch')));
});

test('theme options have one source: core tokens via the theme feature', () => {
  assert.ok(THEME_ACCENTS.every((accent) => TAG_COLORS.includes(accent)));
  assert.deepEqual(THEME_OPTIONS.accent, THEME_ACCENTS);
  assert.deepEqual(THEME_OPTIONS.surface, THEME_SURFACES);
  assert.equal(TAG_COLORS.length, 18);
  assert.equal(TAG_ICONS.length, 33);
  assert.ok(TAG_ICONS.every((icon) => ICON_NAMES.includes(icon)),
    'every stored icon token has a shape in the single icon registry');
});

test('saved light surface applies before paint; no fake Icon set control', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const head = index.slice(0, index.indexOf('</head>'));
  assert.match(head, /<script type="module" blocking="render" src="\.\/ui\/app\/theme-tab\.mjs"><\/script>/);
  assert.ok(head.indexOf('theme-tab.mjs') < head.indexOf('pixie-theme.css'),
    'theme module loads before the stylesheet paints');
  assert.doesNotMatch(index, /iconset|Icon set/);
  const tab = readFileSync(new URL('../ui/app/theme-tab.mjs', import.meta.url), 'utf8');
  assert.match(tab, /^applyThemeToRoot\(readStoredTheme\(\)\);/m);
  assert.doesNotMatch(tab, /localStorage|sessionStorage/);
});

test('browserStorage adapter: safe reads/writes, fail-closed remove', () => {
  const kept = new Map();
  const store = browserStorage('local', {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
    removeItem: (key) => kept.delete(key),
  });
  assert.equal(store.set('k', 'v'), true);
  assert.equal(store.get('k'), 'v');
  assert.equal(store.remove('k'), true);
  assert.equal(store.get('k'), null);
  const blocked = browserStorage('local', {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('blocked'); },
  });
  assert.equal(blocked.set('k', 'v'), false);
  assert.throws(() => blocked.probe('k'));
  assert.throws(() => blocked.remove('k'), 'erase must stop, not report success');
});
