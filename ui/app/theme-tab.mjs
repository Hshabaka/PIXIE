// PIXIE ui/app/theme-tab: the Theme tab. Reads this device's saved
// theme, puts its data attributes on the root element, feeds the
// square drop lists that hold every choice, and wires zoom and
// reset. The saved copy is device-local (its own storage key, via
// the local-state feature adapter), never part of the synced
// settings blob, so each device keeps its own. Option values come
// from features/theme THEME_OPTIONS only; this file owns labels
// and placement, Theme owns every visual value.
import {
  THEME_OPTIONS, THEME_ZOOM_STEPS, normalizeTheme, themeAttributes,
  themeIsDefault, zoomStep,
} from '../../features/theme/theme-model.mjs';
import { browserStorage } from '../../features/local-state/local-state.mjs';
import { createPicker } from '../settings/picker.mjs';

export const THEME_KEY = 'pixie.theme.v1';

// One drop list per theme choice: [element id, theme field, label,
// swatch?]. Values are THEME_OPTIONS[field]; labels are derived
// from the value id, with the few readings that differ named here.
const THEME_PICKERS = [
  ['theme-accent-picker-button', 'accent', 'Accent', true],
  ['theme-surface-picker-button', 'surface', 'Surface', true],
  ['theme-font-picker-button', 'font', 'Font', false],
  ['theme-textsize-picker-button', 'textSize', 'Text size', false],
  ['theme-weight-picker-button', 'weight', 'Text weight', false],
  ['theme-spacing-picker-button', 'spacing', 'Line spacing', false],
  ['theme-radius-picker-button', 'radius', 'Corners', false],
  ['theme-density-picker-button', 'density', 'Density', false],
  ['theme-shadow-picker-button', 'shadow', 'Shadow', false],
  ['theme-stroke-picker-button', 'iconStroke', 'Icon stroke', false],
  ['theme-iconsize-picker-button', 'iconSize', 'Icon size', false],
];
const OPTION_LABELS = {
  xlarge: 'Extra large',
  // Icon-size readings: the stored ids are shared with text size,
  // the words he reads for icons are their own.
  'iconSize:small': 'Tiny', 'iconSize:default': 'Normal',
  'iconSize:large': 'Big', 'iconSize:xlarge': 'Huge',
};
function optionLabel(field, value) {
  return OPTION_LABELS[`${field}:${value}`] ?? OPTION_LABELS[value]
    ?? value.charAt(0).toUpperCase() + value.slice(1);
}

function readStoredTheme() {
  try {
    const raw = browserStorage().get(THEME_KEY);
    return normalizeTheme(raw ? JSON.parse(raw) : {});
  } catch {
    return normalizeTheme({});
  }
}

function writeStoredTheme(theme) {
  // A blocked or full store leaves the theme for this session only.
  browserStorage().set(THEME_KEY, JSON.stringify(theme));
}

function applyThemeToRoot(theme) {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  for (const [name, value] of Object.entries(themeAttributes(theme))) {
    root.setAttribute(name, value);
  }
  // Browser chrome follows the surface: read the Theme-owned
  // background token back instead of restating a colour here.
  const meta = globalThis.document.querySelector?.('meta[name="theme-color"]');
  const bg = globalThis.getComputedStyle?.(root)
    .getPropertyValue('--pixie-bg').trim();
  if (meta && bg) meta.setAttribute('content', bg);
}

// Applied at module load, before the app shell installs: index.html
// loads this module render-blocking in <head>, so a saved light
// surface (Paper/Sepia) is on the root element before first paint
// instead of flashing the dark default. Idempotent; the tab
// install below re-reads and re-applies the same theme.
applyThemeToRoot(readStoredTheme());

// ctx-contract: requires=el,setText,state install-requires=el,state provides=renderTheme,setTheme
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

  for (const [id, key, label, swatch] of THEME_PICKERS) {
    const picker = createPicker({
      id, label, columns: 1,
      items: THEME_OPTIONS[key].map((value) => (swatch
        ? { value, label: optionLabel(key, value), themeSwatch: value }
        : { value, label: optionLabel(key, value) })),
      value: S.theme[key],
      onSelect: (value) => setTheme({ [key]: value }),
    });
    pickers[key] = picker;
    el[id.replace('-button', '')].replaceChildren(picker.element);
  }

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
