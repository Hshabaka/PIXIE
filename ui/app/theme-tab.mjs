// PIXIE ui/app/theme-tab: the Theme tab. Reads this device's saved
// theme, puts its data attributes on the root element, feeds the
// square drop lists that hold every choice, and wires zoom and
// reset. The saved copy is device-local (its own storage key), never
// part of the synced settings blob, so each device keeps its own.
import {
  THEME_ZOOM_STEPS, normalizeTheme, themeAttributes, themeIsDefault, zoomStep,
} from '../../features/theme/theme-model.mjs';
import { createPicker } from '../settings/picker.mjs';

export const THEME_KEY = 'pixie.theme.v1';

// One drop list per theme choice: [element id, theme field, label,
// columns, options]. Labels are the words he reads; values are ids
// the stylesheet answers to.
const THEME_PICKERS = [
  ['theme-accent-picker-button', 'accent', 'Accent', 1, [
    ['violet', 'Violet'], ['indigo', 'Indigo'], ['blue', 'Blue'], ['sky', 'Sky'],
    ['cyan', 'Cyan'], ['teal', 'Teal'], ['mint', 'Mint'], ['green', 'Green'],
    ['lime', 'Lime'], ['amber', 'Amber'], ['orange', 'Orange'], ['rose', 'Rose'],
    ['pink', 'Pink'],
  ], 'themeSwatch'],
  ['theme-surface-picker-button', 'surface', 'Surface', 1, [
    ['charcoal', 'Charcoal'], ['slate', 'Slate'], ['midnight', 'Midnight'],
    ['black', 'Black'], ['paper', 'Paper'], ['sepia', 'Sepia'],
  ], 'themeSwatch'],
  ['theme-font-picker-button', 'font', 'Font', 1, [
    ['system', 'System'], ['serif', 'Serif'], ['mono', 'Mono'],
    ['rounded', 'Rounded'], ['sans', 'Sans'], ['verdana', 'Verdana'],
  ]],
  ['theme-textsize-picker-button', 'textSize', 'Text size', 1, [
    ['small', 'Small'], ['default', 'Default'], ['large', 'Large'], ['xlarge', 'Extra large'],
  ]],
  ['theme-weight-picker-button', 'weight', 'Text weight', 1, [
    ['light', 'Light'], ['regular', 'Regular'], ['medium', 'Medium'], ['bold', 'Bold'],
  ]],
  ['theme-spacing-picker-button', 'spacing', 'Line spacing', 1, [
    ['tight', 'Tight'], ['normal', 'Normal'], ['relaxed', 'Relaxed'], ['loose', 'Loose'],
  ]],
  ['theme-radius-picker-button', 'radius', 'Corners', 1, [
    ['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round'], ['pill', 'Pill'],
  ]],
  ['theme-density-picker-button', 'density', 'Density', 1, [
    ['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy'], ['airy', 'Airy'],
  ]],
  ['theme-shadow-picker-button', 'shadow', 'Shadow', 1, [
    ['off', 'Off'], ['soft', 'Soft'], ['medium', 'Medium'], ['deep', 'Deep'],
  ]],
  ['theme-stroke-picker-button', 'iconStroke', 'Icon stroke', 1, [
    ['thin', 'Thin'], ['light', 'Light'], ['regular', 'Regular'], ['bold', 'Bold'],
  ]],
  ['theme-iconsize-picker-button', 'iconSize', 'Icon size', 1, [
    ['small', 'Tiny'], ['default', 'Normal'], ['large', 'Big'], ['xlarge', 'Huge'],
  ]],
];

function readStoredTheme() {
  try {
    const raw = globalThis.localStorage?.getItem(THEME_KEY);
    return normalizeTheme(raw ? JSON.parse(raw) : {});
  } catch {
    return normalizeTheme({});
  }
}

function writeStoredTheme(theme) {
  try {
    globalThis.localStorage?.setItem(THEME_KEY, JSON.stringify(theme));
  } catch {
    // A blocked or full store leaves the theme for this session only.
  }
}

function applyThemeToRoot(theme) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  for (const [name, value] of Object.entries(themeAttributes(theme))) {
    root.setAttribute(name, value);
  }
}

export function installThemeTab(ctx) {
  const { el } = ctx;
  const S = ctx.state;
  S.theme = readStoredTheme();
  applyThemeToRoot(S.theme);
  const pickers = {};

  function renderTheme() {
    for (const [key, picker] of Object.entries(pickers)) picker.setValue(S.theme[key]);
    const index = THEME_ZOOM_STEPS.indexOf(S.theme.zoom);
    el['theme-zoom-range'].value = String(index);
    el['theme-zoom-range'].setAttribute('aria-valuetext', `${S.theme.zoom}%`);
    ctx.setText(el['theme-zoom-value'], `${S.theme.zoom}%`);
    el['theme-zoom-out'].disabled = index === 0;
    el['theme-zoom-in'].disabled = index === THEME_ZOOM_STEPS.length - 1;
    el['theme-reset'].disabled = themeIsDefault(S.theme);
  }

  function setTheme(patch, statusText = '') {
    S.theme = normalizeTheme({ ...S.theme, ...patch });
    writeStoredTheme(S.theme);
    applyThemeToRoot(S.theme);
    if (statusText) ctx.setText(el['theme-status'], statusText);
    renderTheme();
  }

  for (const [id, key, label, columns, options, swatch] of THEME_PICKERS) {
    const picker = createPicker({
      id, label, columns,
      items: options.map(([value, text]) => (swatch
        ? { value, label: text, [swatch]: value } : { value, label: text })),
      value: S.theme[key],
      onSelect: (value) => setTheme({ [key]: value }),
    });
    pickers[key] = picker;
    el[id.replace('-button', '')].replaceChildren(picker.element);
  }
  // The icon set is shown but not offered: Line is all PIXIE draws today.
  const iconSet = createPicker({
    id: 'theme-iconset-button', label: 'Icon set', columns: 1,
    items: [{ value: 'line', label: 'Line' }],
    value: 'line',
  });
  el['theme-iconset-picker'].replaceChildren(iconSet.element);
  el['theme-iconset-picker'].querySelector('.picker-button').disabled = true;

  el['theme-zoom-out'].addEventListener('click', () => {
    setTheme({ zoom: zoomStep(S.theme, -1) });
  });
  el['theme-zoom-in'].addEventListener('click', () => {
    setTheme({ zoom: zoomStep(S.theme, 1) });
  });
  el['theme-zoom-range'].addEventListener('input', () => {
    const step = THEME_ZOOM_STEPS[Number(el['theme-zoom-range'].value)];
    if (step) setTheme({ zoom: step });
  });
  el['theme-reset'].addEventListener('click', () => {
    setTheme(normalizeTheme({}), 'Theme reset to the default.');
  });
  // Another tab on this device changes the theme: follow it here.
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== THEME_KEY) return;
    S.theme = readStoredTheme();
    applyThemeToRoot(S.theme);
    renderTheme();
  });

  Object.assign(ctx, { renderTheme, setTheme });
}
