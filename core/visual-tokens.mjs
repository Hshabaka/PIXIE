// PIXIE core/visual-tokens: the registered color and icon
// contract for stored page/tag records. Theme maps each color
// token to a value once; UI icon shapes live in ui/icons.mjs.
// A stored icon is a registered name or one symbol grapheme
// (for example an emoji); free text and CSS values never enter
// a record. Legacy unregistered colors are rejected visibly on
// read instead of being silently reinterpreted.
export const COLOR_TOKENS = Object.freeze([
  'accent', 'green', 'violet', 'amber', 'rose', 'blue', 'teal', 'red', 'neutral',
]);
export const ICON_TOKENS = Object.freeze([
  'star', 'moon', 'heart', 'briefcase', 'check', 'dot', 'tag', 'date',
  'reminder', 'device', 'sync', 'automation', 'advanced', 'repeat',
  'user', 'move', 'delete', 'up', 'down', 'indent', 'outdent',
]);
const SYMBOL = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*$/u;
export function normalizeColorToken(value, makeError) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !COLOR_TOKENS.includes(value.trim())) {
    throw makeError('unregistered color token');
  }
  return value.trim();
}
export function normalizeIconToken(value, makeError) {
  if (value === null || value === undefined || value === '') return null;
  const icon = typeof value === 'string' ? value.trim() : '';
  if (ICON_TOKENS.includes(icon) || SYMBOL.test(icon)) return icon;
  throw makeError('unregistered icon token');
}
