// PIXIE core: the one tag-color rule. A tag stores a color name; the
// model turns it into a token Theme maps to an actual color. Unknown
// names fall back to neutral, and common synonyms map to the token
// they mean, so a stored name never reaches the stylesheet raw.
export const TAG_COLOR_TOKENS = [
  'neutral', 'accent', 'green', 'violet', 'amber', 'rose',
  'blue', 'teal', 'red',
];
const COLOR_ALIASES = {
  cyan: 'accent', sky: 'blue', purple: 'violet', pink: 'rose',
  orange: 'amber', yellow: 'amber', lime: 'green', emerald: 'green',
  indigo: 'violet', gray: 'neutral', grey: 'neutral', white: 'neutral',
};

export function tagColorToken(color) {
  const token = String(color ?? '').trim().toLowerCase();
  if (TAG_COLOR_TOKENS.includes(token)) return token;
  return COLOR_ALIASES[token] ?? 'neutral';
}
