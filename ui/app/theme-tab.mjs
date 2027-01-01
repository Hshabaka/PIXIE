// PIXIE ui/app/theme-tab: the Theme tab. Reads this device's saved
// theme, puts its data attributes on the root element, paints the
// tab's pressed state and wires the controls. The saved copy is
// device-local (its own storage key), never part of the synced
// settings blob, so each device keeps its own theme.
import {
  THEME_ZOOM_STEPS, normalizeTheme, themeAttributes, themeIsDefault, zoomStep,
} from '../../features/theme/theme-model.mjs';

export const THEME_KEY = 'pixie.theme.v1';

const THEME_GROUPS = [
  ['theme-accent', 'accent'],
  ['theme-surface', 'surface'],
  ['theme-font', 'font'],
  ['theme-textsize', 'textSize'],
  ['theme-stroke', 'iconStroke'],
  ['theme-iconsize', 'iconSize'],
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

  function renderTheme() {
    for (const [id, key] of THEME_GROUPS) {
      for (const button of el[id].querySelectorAll('button[data-value]')) {
        button.disabled = false;
        button.setAttribute('aria-pressed', String(button.dataset.value === S.theme[key]));
      }
    }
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

  for (const [id, key] of THEME_GROUPS) {
    el[id].addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      setTheme({ [key]: button.dataset.value });
    });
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
