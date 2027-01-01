// PIXIE ui/page/page-tag-line: the tags a page carries beside its name
// The tags a page carries, standing beside its name (his note of 31 Dec, third
// round: they moved up from their own line under the name to the name's own line,
// smaller, thinner and lighter). A tag wears its colour - the chip's text and its
// mark alike - and its icon where the '#' would stand, the same way the picture
// draws it (note 74).
import { createIcon } from '../icons.mjs';
import { tagColorToken } from '../../features/pages/page-visuals.mjs';

export function createPageTagLine(state, page) {
  const row = document.createElement('div');
  row.className = 'page-tag-line';
  for (const tagId of page.tags ?? []) {
    const tag = state.tags.find((one) => one.id === tagId);
    // A tag with no name is skipped, the same way the picture skips one: a chip
    // reading only its mark says nothing.
    if (!tag || !String(tag.name ?? '').trim()) continue;
    const chip = document.createElement('span');
    chip.className = 'page-chip';
    // The colour is the chip's own, so its words and its mark are drawn in it.
    chip.dataset.tagColor = tagColorToken(tag.color);
    if (tag.icon) {
      chip.append(createIcon(tag.icon), document.createTextNode(String(tag.name ?? '').trim()));
    } else {
      const swatch = document.createElement('span');
      swatch.className = 'page-chip-swatch';
      chip.append(swatch, document.createTextNode(String(tag.name).trim()));
    }
    row.append(chip);
  }
  row.hidden = row.childElementCount === 0;
  return row;
}
