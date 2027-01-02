// PIXIE features/theme: the Theme tab's stored choices and the rules
// that keep them valid. This file holds ids only - every colour, font
// stack, size and zoom value lives in theme/pixie-theme.css and is
// selected by the data attributes themeAttributes() returns.
// Colour/icon ids have one source: core/visual-tokens (the stored
// record contract). This feature re-exports them for UI pickers
// (UI may not import Core) and derives the accent subset, so no
// second hand-copied list can drift from the registered tokens.
import { COLOR_TOKENS, ICON_TOKENS } from '../../core/visual-tokens.mjs';

export const THEME_SCHEMA = 1;
export const TAG_COLORS = COLOR_TOKENS;
export const TAG_ICONS = ICON_TOKENS;
// Stored colours that are not offered as a theme accent: 'accent'
// means "follow the theme", and sand/brown/red/neutral have no
// accent ramp in Theme. Everything else registered is an accent.
const NON_ACCENT_COLORS = new Set(['accent', 'sand', 'brown', 'red', 'neutral']);
export const THEME_ACCENTS = Object.freeze(
  COLOR_TOKENS.filter((color) => !NON_ACCENT_COLORS.has(color)),
);
export const THEME_SURFACES = Object.freeze([
  'charcoal', 'slate', 'midnight', 'black', 'paper', 'sepia',
]);
export const THEME_FONTS = Object.freeze(['system', 'serif', 'mono', 'rounded', 'sans', 'verdana']);
export const THEME_TEXT_SIZES = Object.freeze(['small', 'default', 'large', 'xlarge']);
export const THEME_WEIGHTS = Object.freeze(['light', 'regular', 'medium', 'bold']);
export const THEME_SPACINGS = Object.freeze(['tight', 'normal', 'relaxed', 'loose']);
export const THEME_RADII = Object.freeze(['sharp', 'soft', 'round', 'pill']);
export const THEME_DENSITIES = Object.freeze(['compact', 'normal', 'roomy', 'airy']);
export const THEME_SHADOWS = Object.freeze(['off', 'soft', 'medium', 'deep']);
export const THEME_ZOOM_STEPS = Object.freeze([85, 90, 95, 100, 105, 110, 115, 120]);
export const THEME_ICON_STROKES = Object.freeze(['thin', 'light', 'regular', 'bold']);
export const THEME_ICON_SIZES = Object.freeze(['small', 'default', 'large', 'xlarge']);
// The one option list per theme field, keyed by the stored field
// name. UI pickers read this; they never restate the values.
export const THEME_OPTIONS = Object.freeze({
  accent: THEME_ACCENTS,
  surface: THEME_SURFACES,
  font: THEME_FONTS,
  textSize: THEME_TEXT_SIZES,
  weight: THEME_WEIGHTS,
  spacing: THEME_SPACINGS,
  radius: THEME_RADII,
  density: THEME_DENSITIES,
  shadow: THEME_SHADOWS,
  iconStroke: THEME_ICON_STROKES,
  iconSize: THEME_ICON_SIZES,
});

export const DEFAULT_THEME = Object.freeze({
  schema: THEME_SCHEMA,
  accent: 'violet',
  surface: 'charcoal',
  font: 'system',
  textSize: 'default',
  weight: 'regular',
  spacing: 'normal',
  radius: 'soft',
  density: 'normal',
  shadow: 'soft',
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
    weight: pick(source.weight, THEME_WEIGHTS, DEFAULT_THEME.weight),
    spacing: pick(source.spacing, THEME_SPACINGS, DEFAULT_THEME.spacing),
    radius: pick(source.radius, THEME_RADII, DEFAULT_THEME.radius),
    density: pick(source.density, THEME_DENSITIES, DEFAULT_THEME.density),
    shadow: pick(source.shadow, THEME_SHADOWS, DEFAULT_THEME.shadow),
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
    'data-theme-weight': t.weight,
    'data-theme-spacing': t.spacing,
    'data-theme-radius': t.radius,
    'data-theme-density': t.density,
    'data-theme-shadow': t.shadow,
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
