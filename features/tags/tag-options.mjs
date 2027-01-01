// PIXIE features/tags: the option lists a tag definition can use.
// Icons and colours are registered once in core; this facade hands
// them to the UI, so the Tags screen and the Settings panel offer the
// same choices and neither keeps its own copy of the list.
import { COLOR_TOKENS, ICON_TOKENS } from '../../core/visual-tokens.mjs';

export function tagVisualOptions() {
  return { icons: [...ICON_TOKENS], colors: [...COLOR_TOKENS] };
}

// The same two lists under the names the tag card and the tag menu read.
export const TAG_COLORS = COLOR_TOKENS;
export const TAG_ICONS = ICON_TOKENS;
