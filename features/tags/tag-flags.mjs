// PIXIE features/tags/tag-flags: the two flags a tag carries, and the one
// question a filter asks of them. A tag is a task tag, a personal tag, both or
// neither; the flags live on the definition, so a page carries the meaning of
// every tag on it. Nothing here stores state or draws anything: it answers
// "which pages match these flags" for whatever surface asks next.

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
