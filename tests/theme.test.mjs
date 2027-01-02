// PIXIE tests: Theme model rules. Defaults, unknown values falling
// back, the zoom ladder clamping at both ends, the root attribute
// map, and the default check the reset button reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME, THEME_ZOOM_STEPS, normalizeTheme, themeAttributes, themeIsDefault, zoomStep,
} from '../features/theme/theme-model.mjs';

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
