// PIXIE core/visual-tokens: the registered color and icon
// contract for stored page/tag records. Theme maps each color
// token to a value once; UI icon shapes live in ui/icons.mjs.
// A stored icon is a registered name or one symbol grapheme
// (for example an emoji); free text and CSS values never enter
// a record. Safe legacy tokens already stored are preserved on
// read and merge so old data is never lost; every new write must
// use a registered token (assertRegisteredVisualTokens).
export const COLOR_TOKENS = Object.freeze([
  'accent', 'violet', 'indigo', 'blue', 'sky', 'cyan', 'teal', 'mint',
  'green', 'lime', 'amber', 'orange', 'sand', 'brown', 'red', 'rose',
  'pink', 'neutral',
]);
export const ICON_TOKENS = Object.freeze([
  'star', 'moon', 'heart', 'briefcase', 'check', 'dot', 'tag', 'date',
  'reminder', 'device', 'sync', 'automation', 'advanced', 'repeat',
  'user', 'move', 'delete', 'up', 'down', 'indent', 'outdent',
  'book', 'cart', 'mail', 'camera', 'music', 'home',
  'money', 'food', 'idea', 'travel', 'call', 'health',
]);
const SYMBOL = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*$/u;
const LEGACY_COLOR = /^[a-z][a-z0-9-]{0,63}$/i;
const LEGACY_ICON = /^[\p{L}\p{N} _-]{1,64}$/u;
export function normalizeColorToken(value, makeError) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !LEGACY_COLOR.test(value.trim())) {
    throw makeError('unregistered color token');
  }
  return value.trim();
}
export function normalizeIconToken(value, makeError) {
  if (value === null || value === undefined || value === '') return null;
  const icon = typeof value === 'string' ? value.trim() : '';
  if (ICON_TOKENS.includes(icon) || SYMBOL.test(icon) || LEGACY_ICON.test(icon)) return icon;
  throw makeError('unregistered icon token');
}
export function assertRegisteredVisualTokens({ icon = null, color = null }, makeError) {
  if (color !== null && color !== undefined && color !== ''
      && !COLOR_TOKENS.includes(String(color).trim())) {
    throw makeError('unregistered color token');
  }
  if (icon !== null && icon !== undefined && icon !== '') {
    const value = typeof icon === 'string' ? icon.trim() : '';
    if (!ICON_TOKENS.includes(value) && !SYMBOL.test(value)) {
      throw makeError('unregistered icon token');
    }
  }
}
