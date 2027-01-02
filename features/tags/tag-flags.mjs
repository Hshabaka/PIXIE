// PIXIE features/tags/tag-flags: the two flags a tag carries, and the one
// question a filter asks of them. A tag is a task tag, a personal tag, both or
// neither; the flags live on the definition, so a page carries the meaning of
// every tag on it. Nothing here stores state or draws anything: it answers
// "which pages match these flags" for whatever surface asks next. It also
// owns the Settings draft shape for the fields a tag defines: the type
// options (from the core registry, never a second list) and the draft
// validation the save path runs before any write.
import { TAG_FIELD_TYPES } from '../../core/tag.mjs';

const FIELD_TYPE_LABELS = {
  text: 'Text', number: 'Number', date: 'Date',
  link: 'Link / reference', checkbox: 'Checkbox',
};
export const TAG_FIELD_TYPE_OPTIONS = TAG_FIELD_TYPES.map((value) => ({
  value, label: FIELD_TYPE_LABELS[value] ?? value,
}));

// The editable copy of a definition's fields. Extras a newer build
// wrote ride along untouched so saving from this build keeps them.
export function tagFieldDraft(tag) {
  return (tag?.fields ?? []).map((field) => ({ ...field }));
}

// Clean a draft for saving, or say why it cannot save. Removing a
// field from the draft removes only the definition; stored page
// values are never touched by a definition save.
export function cleanTagFieldDraft(fields) {
  const cleaned = [];
  const names = new Set();
  for (const field of fields ?? []) {
    const name = String(field?.name ?? '').trim();
    if (!name) return { error: 'Every field needs a name. Nothing was written.' };
    if (names.has(name.toLocaleLowerCase())) {
      return { error: `Two fields are named "${name}". Nothing was written.` };
    }
    if (!TAG_FIELD_TYPES.includes(field?.type)) {
      return { error: `Field "${name}" has an unknown type. Nothing was written.` };
    }
    names.add(name.toLocaleLowerCase());
    cleaned.push({ ...field, name });
  }
  return { fields: cleaned };
}

export function tagFlags(tag) {
  return { task: tag?.task === true, personal: tag?.personal === true };
}

// A page matches when every flag asked for is carried by at least one of its
// tags. Asking for nothing returns the live pages, which is what a filter with
// no flag chosen means. Asking for both means the page carries a task tag and
// a personal tag - they may be the same tag or two different ones, because the
// question is about the page, not about one definition.
export function pagesMatchingTagFlags(pages, tags, wanted = {}) {
  const task = wanted.task === true;
  const personal = wanted.personal === true;
  const live = (pages ?? []).filter((page) => page && !page.deleted);
  if (!task && !personal) return live;
  const byId = new Map((tags ?? []).map((tag) => [tag.id, tag]));
  return live.filter((page) => {
    const carried = (page.tags ?? []).map((id) => byId.get(id)).filter(Boolean);
    const carries = (flag) => carried.some((tag) => tag[flag] === true);
    return (!task || carries('task')) && (!personal || carries('personal'));
  });
}

// The count a switch row shows beside its name: how many live pages the flag
// would keep. Zero is a real answer and reads as zero, never as blank.
export function countByTagFlag(pages, tags, flag) {
  return pagesMatchingTagFlags(pages, tags, { [flag]: true }).length;
}
