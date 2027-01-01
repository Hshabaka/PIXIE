// PIXIE features/pages/page-task: which tags make a page a task, and the task tally a row shows
// Which tags make a page a task, and which pages are tasks because of them.
//
// His note of 1 Jan: the flag lives on the tag's own record, so it is set once in
// the tag's card and every page carrying that tag is a task page. The tag's name
// has nothing to do with it - a tag called anything at all is a task tag once its
// box is ticked, and a page carrying one is a task page whatever else it carries.
export function isTaskTag(tag) {
  return tag?.task === true;
}

// The ids of the task tags, made once for a pass over many pages: a page is a task
// page when any of its tags is in here.
export function taskTagIds(state) {
  const ids = new Set();
  for (const tag of state.tags ?? []) if (isTaskTag(tag)) ids.add(tag.id);
  return ids;
}

export function isTaskPage(state, page, ids = taskTagIds(state)) {
  if (!page) return false;
  return (page.tags ?? []).some((id) => ids.has(id));
}

// What a row has to say about tasks: whether its page is one itself and whether
// that page is finished, or - for a page that is not a task but holds some - how
// many of the task pages directly under it are done. A page that is a task speaks
// for itself; only a page that is not one counts what it holds (his model of
// 1 Jan: a task row wears the box, a row that only holds tasks wears the box and
// the count).
// Every page under this one, at any depth: the count a row wears is the whole
// branch, not the row directly below it (his note of 1 Jan, released 1 Jan).
function branchOf(state, rootId) {
  const out = [];
  const seen = new Set([rootId]);
  let frontier = [rootId];
  while (frontier.length) {
    const next = [];
    for (const parent of frontier) {
      for (const one of state.pages ?? []) {
        if (one.deleted || one.parentId !== parent || seen.has(one.id)) continue;
        seen.add(one.id);
        out.push(one);
        next.push(one.id);
      }
    }
    frontier = next;
  }
  return out;
}

export function taskTally(state, page, ids = taskTagIds(state)) {
  const task = isTaskPage(state, page, ids);
  const done = page?.taskDone === true;
  const held = task ? [] : branchOf(state, page?.id).filter((one) => isTaskPage(state, one, ids));
  return {
    task,
    done,
    holds: held.length,
    holdsDone: held.filter((one) => one.taskDone === true).length,
  };
}
