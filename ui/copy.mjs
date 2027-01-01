// PIXIE copy: every word the preview says, in one place.
//
// Nothing else in the preview writes a sentence, a label, a placeholder or an
// accessible name. Changing a word is a change to this file and nowhere else,
// and reading what the screen can say is reading this file. It is grouped the
// way the screen is: the shell (the page card, the two editors, the filter, the
// notes at the foot), the graph (bar, ring, cards, search, the corner button),
// and the date panel with its clock.
//
// The marks that stand for something rather than say it are here too, at the
// top, because a '#' in a label is a word as far as the picture is concerned.
// Nothing here is logic: a value, or a small function that fills in a name or a
// count. Numbers and dates are formatted where they are worked out
// (features/pages/page-when.mjs); this file only writes them down.

// A tag's hash, the cross that takes a filter off, and the two month arrows.
export const MARKS = {
  tag: '#',
  tagLead: '# ',
  clear: '\u00d7',
  previous: '\u2039',
  next: '\u203a',
};

// A tag written the way the whole preview writes it: "# design".
export function tagLabel(name) {
  return `${MARKS.tag} ${String(name ?? '').trim()}`;
}

// "1 page" / "3 pages", and the same for tags: the only two counts the
// preview says out loud.
export function pageCount(count) {
  return `${count} ${count === 1 ? 'page' : 'pages'}`;
}

export function tagCount(count) {
  return `${count} ${count === 1 ? 'tag' : 'tags'}`;
}

// The bar's magnifier, its field and the field's own name all say the same
// three words; the preview says them once.
const SEARCH_ALL = 'Search all pages';

export const COPY = {
  // Words used in more than one place, written once.
  common: {
    untitled: 'Untitled',
    untitledPage: 'Untitled page',
    home: 'Home',
    page: 'Page',
    cancel: 'Cancel',
    save: 'Save',
    close: 'Close',
    edit: 'Edit',
    done: 'Done',
    ok: 'OK',
    undo: 'Undo',
    delete: 'Delete',
    // A page that is a place rather than a note: it never moves and it is never
    // deleted, so the card says so instead of offering a press that would not
    // land (his note of 1 Jan, on the delete and the move).
    stays: (title) => `${title} stays where it is.`,
    noIcon: 'No icon',
    noIconLower: 'no icon',
  },

  // The shell: the page card, the page editor, the tag editor, the filter pill
  // and the line of note at the foot of the picture.
  shell: {
    // The page a dropped dot opens: the page itself, and the bar of actions at
    // its foot. The kicker is `common.page`.
    page: {
      label: (title) => `${title} page`,
      write: 'Write a line\u2026',
      writeLabel: 'Write a line on this page',
      writeTask: 'Write a task\u2026',
      writeTaskLabel: 'Write a task on this page',
      // A line of the page: what type it is, and the three things a hand can do
      // to it - edit its words, change its type, pick it.
      line: {
        edit: 'Edit this line',
        select: 'Pick this line',
        deselect: 'Put this line back',
        typeOf: (type) => `${type} line - change its type`,
        tick: 'Mark this line done',
        untick: 'Mark this line not done',
        types: {
          dash: 'Dash',
          todo: 'To-do',
          bullet: 'Bullet',
          number: 'Number',
          note: 'Note',
        },
        // The comment a line carries: the answer in the type list that makes one,
        // the words the field is written with, and the name a written one opens
        // under (his note of 1 Jan, third round). The page read these three from
        // the line and they lived with the selection, so the field said
        // "undefined" until they moved here.
        comment: 'Comment',
        commentPick: 'Pick this comment',
        commentEdit: 'Edit this comment',
        commentPlaceholder: 'Write a comment\u2026',
        // The arrow beside a line's circle: it folds what hangs under the line.
        fold: 'Show or hide what hangs under this line',
      },
      // What the bar says while items are picked: it acts on them, not on the
      // page (his note of 31 Dec, fourth round).
      selection: {
        count: (n) => `${n} picked`,
        pick: 'Pick this page',
        unpick: 'Put this page back',
        indent: 'Move this line under the one above it',
        outdent: 'Move this line back out',
        up: 'Move this up',
        down: 'Move this down',
        commentIn: 'Move this comment in',
        commentOut: 'Move this comment out',
        commentAt: (value) => `Comment, ${value}`,
        comments: 'comments',
        deletePicked: 'Delete what is picked',
        deleted: (n) => `${n} removed.`,
      },
      // The way out of a page, in the bottom corner.
      home: 'Home',
      // The page's own name, typed where it stands.
      title: {
        edit: 'Change the page name',
      },
      // What the page says about when it is, at the top right: the day in words,
      // the time, the reminder and the repeat as marks.
      // A task page's box in its header: the one press that finishes the page. The
      // box itself carries no tick - the check stands beside the name (his note of
      // 1 Jan), so the box only has to say what pressing it will do.
      task: {
        finish: 'Mark this page done',
        reopen: 'Mark this page not done',
        done: 'Done',
        // The count beside the box of a page that only holds tasks.
        count: (done, all) => `${done} of ${all} tasks done`,
        holds: 'Tasks done on the pages this one holds',
      },
      marks: {
        when: 'When this page is',
        time: (value) => `Time, ${value}`,
        reminder: 'Reminder',
        repeat: (value) => `Repeat, ${String(value).toLowerCase()}`,
      },
      // The menu the composer's slash opens: the same list of types a line's own
      // mark opens, and one thing more - a page, which adds a row to the tree under
      // this page. Tag and time are not in it: both live in the bar at the foot
      // (his note of 31 Dec, fifth round).
      insert: {
        mark: '/',
        label: 'Insert something',
        page: 'Page',
      },
      // The rows under a page: what hangs under one of them, opened or closed.
      tree: {
        // The arrow in the middle of the rule: the whole lower half, folded away to
        // give the writing the room (his note of 1 Jan).
        shutSection: 'Fold the pages under this one',
        openSection: 'Open the pages under this one',
        open: (title) => `Open what hangs under ${title}`,
        close: (title) => `Close what hangs under ${title}`,
      },
      // The bar at the foot: the page's own actions at its right end and the Home
      // mark at the bar's end (his note of 1 Jan, third round: the rail on the
      // right edge is gone and its actions live down here).
      bar: {
        tag: 'Tag this page',
        when: 'When this page is',
      },
    },
    panel: {
      kicker: 'Page',
      label: (title) => `${title} page`,
      date: 'Date',
      tags: 'Tags',
    },
    // The page's tags, changed from the bar's own tag button: a sheet over the page.
    tags: {
      kicker: 'Tags',
      title: 'Tags',
      empty: 'No tags yet.',
      label: (title) => `Tags on ${title || 'page'}`,
      saved: 'Tags saved.',
    },
    tagEditor: {
      kicker: 'Edit tag',
      label: (name) => `Edit tag ${name}`,
      name: 'Tag name',
      fieldName: 'Name',
      colour: 'Colour',
      icon: 'Icon',
      task: 'Task',
      taskHint: 'A page carrying this tag is a task page.',
      taskLabel: (on) => (on ? 'Task: on. Tap to turn it off.' : 'Task: off. Tap to make this a task tag.'),
      saved: 'Tag saved.',
      savedFresh: 'Tag saved. It joins the row once a page carries it.',
    },
    filter: {
      // The filter icon beside the search and the panel it opens (his note of
      // 1 Jan): five drop lists, each starting at Any.
      panel: {
        label: 'Filter the picture',
        title: 'Filter',
        clear: 'Clear',
        any: 'Any',
        tag: 'Hashtag',
        kind: 'Kind',
        task: 'Task',
        note: 'Not a task',
        state: 'State',
        done: 'Done',
        open: 'Not done',
        hashtag: 'Has a hashtag',
        has: 'Has one',
        none: 'None',
        time: 'Time',
        withTime: 'Has a time',
        noTime: 'No time',
        between: 'Made between',
        foot: 'The picture shows only the pages that answer every list.',
        empty: 'No page answers this filter.',
        rules: (count) => (count === 1 ? '1 rule' : `${count} rules`),
      },
      clear: 'Show the whole graph',
      reminder: 'pages with a reminder',
      showing: (what, count) => `Showing ${what} \u00b7 ${count}`,
      showingPages: (count, rules) => `Showing ${count} \u00b7 ${rules}`,
      noReminder: 'No page has a reminder yet.',
      noTag: 'No page carries this tag yet.',
    },
    notes: {
      added: 'A new page is on the picture.',
      deleted: (parts) => `Deleted ${parts}.`,
      moved: 'Moved under its new parent.',
      movedOne: 'Moved.',
      movedMany: (n) => `Moved ${n} pages.`,
      movedManyUnder: (n) => `Moved ${n} pages under their new parent.`,
      topLevel: 'Back at the top level.',
      tagOn: (name, count) => `${tagLabel(name)} on ${count}.`,
      tagOff: (name, count) => `${tagLabel(name)} off ${count}.`,
      refusedSelf: 'A page cannot become a child of itself.',
      refusedDescendant: 'That page is under one of the pages you are moving.',
      refusedMember: 'That page is already in the group.',
      joiner: ' and ',
    },
    // The line a tap on Home opens: one quick note at a time, filed under Daily.
    quickAdd: {
      placeholder: 'Write a line\u2026',
      label: 'Write a quick note',
      send: 'Save this note and go back to Home',
      daily: 'Daily',
    },
    // A new dot made from the corner of the picture, and a new tag's name.
    newPage: { title: 'New page', line: 'A new page.' },
    newTag: (n) => `tag ${n}`,
  },

  // The graph itself: the picture's own accessible name and the line it
  // announces, the bar, the ring around a held dot, the cards, search and the
  // corner button.
  graph: {
    canvas: {
      label: 'Pages graph',
      jumped: (title) => `Jumped to ${title}.`,
      // What a count circle says inside itself.
      pagesOn: (count) => `Pages | ${count}`,
    },
    filters: {
      label: 'Lines shown',
      parent: 'Parent lines',
      child: 'Child lines',
      tags: 'Tag lines',
      search: SEARCH_ALL,
      reminder: 'Pages with a reminder',
    },
    ring: {
      move: 'Move this page',
      delete: 'Delete',
      tag: 'Tag this page',
      edit: 'Edit this dot',
    },
    bar: {
      // The one thing the filter bar can do for a single carried dot.
      open: 'Open',
      tag: 'Tag these pages',
      move: 'Move these pages',
      delete: 'Delete these pages',
    },
    add: {
      label: 'Add a page or a tag',
      page: 'Page',
      tag: 'Tag',
    },
    search: {
      placeholder: SEARCH_ALL,
      label: SEARCH_ALL,
      collapse: (title) => `Collapse ${title}`,
      expand: (title) => `Expand ${title}`,
      noMatch: 'No page matches that.',
      noPages: 'No pages yet.',
    },
    cards: {
      tagTitle: (title) => `Tag "${title}"`,
      tagTitleMany: (n) => `Tag ${n} pages`,
      tagHint: 'Tap a tag to put it on, or to take it off.',
      moveTitle: (title) => `Move "${title}"`,
      moveTitleMany: (n) => `Move ${n} pages`,
      moveUnder: (name) => `Move under "${name}"`,
      moveToHome: 'Move to Home',
      refusedUnder: (name) => `"${name}" is under that page, so it cannot be its parent.`,
      refused: 'That move is not possible.',
      openMany: 'Open the page they belong under, then tap here.',
      openOne: 'Open the page it belongs under, then tap here.',
      movedTitle: (title) => `Moved "${title}"`,
      movedManyTitle: (n) => (n === 1 ? 'Moved 1 page' : `Moved ${n} pages`),
      under: (name) => `Under "${name}".`,
      deleteTitle: (title) => `Delete "${title}"?`,
      deleteHasChildren: 'It has pages under it.',
      moveUp: 'Move up',
      deleteAll: 'Delete all',
      deleteManyTitle: (n) => `Delete ${n} pages?`,
      deleteManyHint: 'Their children move up to the pages above them.',
      deleteTagTitle: (name) => `Delete "${name}"?`,
      deleteTagOn: (n) => `It is on ${pageCount(n)}. They stay, they lose the label.`,
      deleteTagNone: 'No page carries it.',
      deletedTagTitle: (name) => `Deleted "${name}"`,
    },
  },

  // When a page is: the panel Ultima's picker became, the clock face inside it,
  // and the one line the page's When button carries.
  date: {
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
    // The repeat's unit, as the page stores it and as it is read out.
    units: [['day', 'days'], ['week', 'weeks'], ['month', 'months'], ['year', 'years']],
    picker: {
      label: 'Date',
      previous: 'Previous month',
      next: 'Next month',
      time: 'Time',
      reminder: 'Reminder',
      repeat: 'Repeat',
      every: 'Every',
      number: 'Number',
      unit: 'Unit',
      clear: 'Clear date',
      done: 'Done',
      am: 'AM',
      pm: 'PM',
    },
    clock: {
      hour: 'Hour',
      minutes: 'Minutes',
      am: 'AM',
      pm: 'PM',
      cancel: 'Cancel',
      ok: 'OK',
    },
    when: {
      repeats: 'Repeats',
      every: (n, unit) => `Every ${n} ${unit}`,
      reminder: 'Reminder at that time',
    },
  },
};
