// PIXIE features/graph/graph-edges: the graph as plain data. One node per live
// page - its title, the colour it is drawn in (its first tag's) and the tag
// chips it carries - and one node per tag that a live page uses. There is no
// separate Home dot: a page with no live parent is a root itself, and the clear
// lines run from a root page down to its first layer. Four line kinds, each
// meaning one thing: root (a root page to its first layer: the clear line),
// parent (below that: the fainter line), tag (a page to a tag it carries:
// dashed) and reference (one page linking to another: dotted). Deleted pages
// and deleted tags never reach the graph.
import { pageTitle } from '../../core/page-title.mjs';
import { tagColorToken } from '../../core/tag-color.mjs';

export const TAG_PREFIX = 'tag:';

function tagNodeId(tagId) {
  return `${TAG_PREFIX}${tagId}`;
}

function livePages(pagesInput) {
  return (pagesInput ?? []).filter((page) => page && !page.deleted);
}

function liveTags(tagsInput) {
  return (tagsInput ?? []).filter((tag) => tag && !tag.deleted && tag.id);
}

// The chips a page shows: its assigned tags that still exist, in stored order,
// each carrying the token Theme paints it with. An unknown tag id is skipped
// rather than drawn as a blank chip.
function pageChips(page, tagsById) {
  return (page.tags ?? [])
    .map((id) => tagsById.get(id))
    .filter(Boolean)
    .map((tag) => ({
      id: tag.id,
      name: String(tag.name ?? '').trim(),
      colorToken: tagColorToken(tag.color),
    }))
    .filter((chip) => chip.name);
}

// Home is the app's Home, not a page: in this app every page is a top-level
// line of its own, so the picture anchors them all on one Home dot. No page is
// ever renamed to Home, and a page that hangs from nothing keeps its own name
// and sits on the first level under it.
export const HOME_ID = 'home';

function homeNode(title) {
  return {
    id: HOME_ID,
    kind: 'home',
    depth: 0,
    title,
    colorToken: 'text',
    chips: [],
  };
}

// What a page says about when it is: a time on its date, a reminder, or a
// repeat. Each is a small icon on the page's mark (note 60), so the picture
// answers "what is due" without opening anything. A page with no date carries
// no mark at all, and a date with no hour is a day, not a time.
function pageMarks(page) {
  const marks = [];
  // A page stores a day on its own when it has no hour, so a time on the date is
  // exactly what the clock mark says.
  if (/T\d{2}:\d{2}/.test(String(page?.date ?? ''))) marks.push('clock');
  if (page?.reminderAt) marks.push('bell');
  if (page?.repeat) marks.push('repeat');
  return marks;
}

function pageNode(page, tagsById, depth = 1, task = null) {
  const chips = pageChips(page, tagsById);
  return {
    id: page.id,
    kind: 'page',
    pageId: page.id,
    depth,
    title: pageTitle(page),
    colorToken: chips[0]?.colorToken ?? tagColorToken(null),
    chips,
    icon: page.icon ?? null,
    marks: pageMarks(page),
    // What the dot owes the task box: a task page is its own box, a page that
    // only holds task pages counts how many inside are done (his model of 1 Jan).
    task,
    // In a filtered picture the page says which page it hangs from, so the
    // picture can keep a branch's pages together (his note of 31 Dec).
    parentKey: page.parentKey,
  };
}

function tagNode(tag, tagLabel) {
  // Note 74: a tag may wear an icon instead of the '#'. When it does, the word is
  // the whole label and the picture draws the icon beside it, so the name never
  // carries a mark the picture is going to draw for itself.
  const name = String(tag.name ?? '').trim();
  const icon = tag.icon ?? null;
  return {
    id: tagNodeId(tag.id),
    kind: 'tag',
    tagId: tag.id,
    title: icon ? name : tagLabel(name),
    icon,
    colorToken: tagColorToken(tag.color),
    chips: [],
  };
}

// A page with no live parent is a root of the picture.
function isRootPage(page, pageIds) {
  return !page?.parentId || !pageIds.has(page.parentId);
}

// Edges are directed in meaning but drawn undirected. A pair is emitted once:
// the same page never joins a tag twice, and a link that points back at a page
// already joined is not doubled.
export function buildGraph(pagesInput, tagsInput = [], labels = {}) {
  // The words a node wears are the UI's: the caller hands in its own labels so
  // this feature stays data only.
  const homeTitle = labels.home ?? '';
  const untitled = labels.untitled ?? '';
  const tagLabel = labels.tagLabel ?? ((name) => name);
  const pages = livePages(pagesInput);
  const tags = liveTags(tagsInput);
  const tagsById = new Map(tags.map((tag) => [tag.id, tag]));
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const pageIds = new Set(pagesById.keys());
  // How far a page sits below Home: a page that hangs from nothing is level 1.
  // The picture draws Home and that first level larger and clearer than the
  // rest.
  const depthOf = (page) => {
    let depth = 1;
    let current = page;
    const seen = new Set([page.id]);
    while (current?.parentId && pageIds.has(current.parentId) && !seen.has(current.parentId)) {
      seen.add(current.parentId);
      depth += 1;
      current = pagesById.get(current.parentId);
    }
    return depth;
  };
  // Which pages are tasks, and how many of the task pages under each page are
  // done: the same reading the rows make, so a dot and a row never disagree.
  const taskIds = new Set(tags.filter((tag) => tag.task === true).map((tag) => tag.id));
  const isTask = (page) => (page.tags ?? []).some((id) => taskIds.has(id));
  const kids = new Map();
  for (const page of pages) {
    if (!page.parentId || !pagesById.has(page.parentId)) continue;
    if (!kids.has(page.parentId)) kids.set(page.parentId, []);
    kids.get(page.parentId).push(page);
  }
  // His note of 1 Jan: a page counts every task page under it down the whole
  // branch, at any depth, not only the ones that hang directly from it.
  const held = new Map();
  for (const page of pages) {
    const tally = { all: 0, done: 0 };
    const stack = [...(kids.get(page.id) ?? [])];
    const seen = new Set();
    while (stack.length) {
      const child = stack.pop();
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (isTask(child)) {
        tally.all += 1;
        if (child.taskDone === true) tally.done += 1;
      }
      stack.push(...(kids.get(child.id) ?? []));
    }
    if (tally.all) held.set(page.id, tally);
  }
  const taskOf = (page) => {
    if (isTask(page)) return { kind: 'task', done: page.taskDone === true };
    const tally = held.get(page.id);
    return tally ? { kind: 'holds', done: tally.done, all: tally.all } : null;
  };
  const nodes = pages.length ? [homeNode(homeTitle)] : [];
  for (const page of pages) nodes.push(pageNode(page, tagsById, depthOf(page), taskOf(page)));
  // His note of 30 Dec: the way in is drawn too. Each page on the way from Home
  // to a filtered answer stands as a dot of its own, faint, with its name beside
  // it, on the line that leads to the answer - so the branch is read as a path
  // and not as a word on a line.
  for (const page of pages) {
    if (!page.trail?.length) continue;
    page.trail.forEach((step, index) => {
      nodes.push({
        id: `path:${page.id}:${index}`,
        kind: 'page',
        pageId: step.id,
        depth: 2,
        title: String(step.title ?? '').trim() || untitled,
        colorToken: tagColorToken(null),
        chips: [],
        marks: [],
        // Where it stands: on the line from Home to the answer, evenly between
        // the two, nearest Home first.
        pathOf: page.id,
        pathT: (index + 1) / (page.trail.length + 1),
      });
    });
  }
  const edges = [];
  const seen = new Set();
  const add = (kind, from, to, extra) => {
    if (from === to) return;
    const key = `${kind}|${[from, to].sort().join('|')}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ kind, from, to, ...extra });
  };
  const used = new Set();
  for (const page of pages) {
    // The clear line leaves Home for a page that hangs from nothing; everything
    // below that first level is the fainter line. In a filtered picture the line
    // Home draws to an answer is the way to it, so it is drawn as a path: faint,
    // with the names of the pages on it (his note of 30 Dec).
    const extra = page.trail?.length ? { context: true } : undefined;
    if (isRootPage(page, pageIds)) add('root', HOME_ID, page.id, extra);
    else add('parent', page.parentId, page.id, extra);
    for (const tagId of page.tags ?? []) {
      if (!tagsById.has(tagId)) continue;
      used.add(tagId);
      add('tag', page.id, tagNodeId(tagId));
    }
  }
  // A tag is drawn only while a dot on the card carries it (note 45): the line is
  // the tag's meaning, and a tag with no line is a label on nothing.
  for (const tag of tags) {
    if (used.has(tag.id)) nodes.push(tagNode(tag, tagLabel));
  }
  return { nodes, edges };
}
