// PIXIE features/theme: the Theme tab's stored choices and the rules
// that keep them valid. This file holds ids only - every colour, font
// stack, size and zoom value lives in theme/pixie-theme.css and is
// selected by the data attributes themeAttributes() returns.
export const THEME_SCHEMA = 1;

export const THEME_ACCENTS = Object.freeze(['violet', 'mint', 'sky', 'amber', 'rose', 'teal']);
export const THEME_SURFACES = Object.freeze(['charcoal', 'slate', 'paper']);
export const THEME_FONTS = Object.freeze(['system', 'serif', 'mono']);
export const THEME_TEXT_SIZES = Object.freeze(['small', 'default', 'large']);
export const THEME_ZOOM_STEPS = Object.freeze([85, 90, 95, 100, 105, 110, 115, 120]);
export const THEME_ICON_STROKES = Object.freeze(['light', 'regular', 'bold']);
export const THEME_ICON_SIZES = Object.freeze(['small', 'default', 'large']);

export const DEFAULT_THEME = Object.freeze({
  schema: THEME_SCHEMA,
  accent: 'violet',
  surface: 'charcoal',
  font: 'system',
  textSize: 'default',
  zoom: 100,
  iconStroke: 'regular',
  iconSize: 'default',
});

function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

export function normalizeTheme(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const zoom = Number(source.zoom);
  return {
    schema: THEME_SCHEMA,
    accent: pick(source.accent, THEME_ACCENTS, DEFAULT_THEME.accent),
    surface: pick(source.surface, THEME_SURFACES, DEFAULT_THEME.surface),
    font: pick(source.font, THEME_FONTS, DEFAULT_THEME.font),
    textSize: pick(source.textSize, THEME_TEXT_SIZES, DEFAULT_THEME.textSize),
    zoom: THEME_ZOOM_STEPS.includes(zoom) ? zoom : DEFAULT_THEME.zoom,
    iconStroke: pick(source.iconStroke, THEME_ICON_STROKES, DEFAULT_THEME.iconStroke),
    iconSize: pick(source.iconSize, THEME_ICON_SIZES, DEFAULT_THEME.iconSize),
  };
}

// The attributes the root element carries. The stylesheet keys every
// variant off these, so no visual value ever passes through script.
export function themeAttributes(theme = DEFAULT_THEME) {
  const t = normalizeTheme(theme);
  return {
    'data-theme-accent': t.accent,
    'data-theme-surface': t.surface,
    'data-theme-font': t.font,
    'data-theme-text': t.textSize,
    'data-theme-zoom': String(t.zoom),
    'data-theme-stroke': t.iconStroke,
    'data-theme-iconsize': t.iconSize,
  };
}

// One step along the zoom ladder, clamped at both ends.
export function zoomStep(theme = DEFAULT_THEME, delta = 0) {
  const current = THEME_ZOOM_STEPS.indexOf(normalizeTheme(theme).zoom);
  const next = Math.min(THEME_ZOOM_STEPS.length - 1, Math.max(0, current + delta));
  return THEME_ZOOM_STEPS[next];
}

export function themeIsDefault(theme = DEFAULT_THEME) {
  const t = normalizeTheme(theme);
  return Object.keys(DEFAULT_THEME).every((key) => t[key] === DEFAULT_THEME[key]);
}
