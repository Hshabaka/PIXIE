// PIXIE ui/graph/graph-cards: the cards a dot asks with
// The cards a dot asks with: the tag question, the move and its Undo, and the
// three deletes. A card is a question, never an edit: what it decides is handed
// back to the view as a call, and the view is what writes.
import { HOME_ID, TAG_PREFIX } from '../../features/graph/graph-edges.mjs';
import { moveCandidate, movePlan } from '../../features/pages/move-page.mjs';
import { tagColorToken } from '../../features/pages/page-visuals.mjs';
import { readColors } from './graph-colors.mjs';
import { COPY, tagLabel } from '../copy.mjs';
import { pageTitle } from '../../features/pages/page-library.mjs';

const UNDO_MS = 6000;

// A tapped dot names the page the moved one will sit under. Home is the top
// level rather than a page, so a tap on Home asks for no parent at all.
function choiceTarget(targetId, homeId) {
  return targetId === homeId ? null : targetId;
}

export function createCards({
  getPages, getTags, getColors, getRoot, getMoveSet, setMoveSet,
  prompt, pageOf, ring, bar, isFixed = () => false,
  onTagMany, onMove, onMoveMany, onDelete, onDeleteMany, onDeleteTag, onRestoreTag,
}) {
  // The way back from a card is a tap for a few seconds, then it is gone.
  let undoTimer = 0;

  // A page that is a place rather than a note - Daily - is never moved and never
  // deleted. The card says so and offers only the way out: a button that cannot
  // land is a lie, and closing in silence leaves him wondering whether it
  // worked (his note of 1 Jan).
  function fixedCard(title, id) {
    prompt.show({
      title,
      hint: COPY.common.stays(pageTitleOf(id)),
      buttons: [{ label: COPY.common.close, tone: 'quiet', onPick: () => {} }],
    });
  }

  // The first page in a set that cannot move or go, if the set holds one.
  function fixedIn(ids) {
    return ids.find((id) => isFixed(id)) ?? null;
  }

  // A hashtag is given to the whole selection at once: the five tags stand in
  // the question line. The card opens on what the page carries now - the tags it
  // has ringed in their own colour, the rest grey - and a tap is a switch: the
  // same tag puts itself on a page that has not got it and takes itself off a
  // page that has.
  function askTag(ids) {
    const palette = getColors() ?? readColors();
    const carries = (id, tagId) => (getPages().find((page) => page.id === id)?.tags ?? []).includes(tagId);
    prompt.show({
      // The tag card stands in the middle of the screen (his note of 1 Jan): it
      // is the one card he opens by asking for it, so it is the one that comes
      // to him instead of sitting in a corner.
      place: 'centre',
      title: ids.length === 1
        ? COPY.graph.cards.tagTitle(pageTitleOf(ids[0]))
        : COPY.graph.cards.tagTitleMany(ids.length),
      hint: COPY.graph.cards.tagHint,
      buttons: [
        ...getTags().map((tag) => ({
          label: tagLabel(tag.name),
          dot: palette[tagColorToken(tag.color)] ?? palette.text,
          active: ids.every((id) => carries(id, tag.id)),
          onPick: () => {
            onTagMany(ids, tag.id);
            // The card is rebuilt from the page as it stands now, so it goes on
            // telling the truth while several tags are switched in a row.
            if (ids.every((id) => getPages().some((page) => page.id === id))) askTag(ids);
          },
        })),
        { label: COPY.common.cancel, tone: 'quiet', onPick: () => {} },
      ],
    });
  }

  // Move is a real edit for one dot and for many. The destination is the page the
  // view is standing in, not a tap on a dot, so the card names where the pages
  // will land before anything is written.
  function moveCard() {
    const ids = getMoveSet();
    if (!ids) return;
    const fixed = fixedIn(ids);
    if (fixed) {
      fixedCard(ids.length > 1
        ? COPY.graph.cards.moveTitleMany(ids.length)
        : COPY.graph.cards.moveTitle(pageTitleOf(ids[0])), fixed);
      return;
    }
    const focus = getRoot();
    const name = focus ? pageTitleOf(focus) : COPY.common.home;
    const many = ids.length > 1;
    const target = choiceTarget(focus ?? HOME_ID, HOME_ID);
    const refused = ids.map((id) => moveCandidate(getPages(), id, target)).find((plan) => !plan.ok);
    prompt.show({
      title: many
        ? COPY.graph.cards.moveTitleMany(ids.length)
        : COPY.graph.cards.moveTitle(pageTitleOf(ids[0])),
      hint: refused
        ? (refused.reason === 'descendant'
          ? COPY.graph.cards.refusedUnder(name)
          : COPY.graph.cards.refused)
        : (many
          ? COPY.graph.cards.openMany
          : COPY.graph.cards.openOne),
      buttons: [
        {
          label: focus ? COPY.graph.cards.moveUnder(name) : COPY.graph.cards.moveToHome,
          tone: 'primary',
          disabled: Boolean(refused),
          onPick: () => {
            if (refused) return;
            // One page keeps its Undo: the move is a real edit and the way back
            // is a tap for a few seconds.
            const one = ids.length === 1 ? ids[0] : null;
            const previousParentId = one ? (pageOf(getPages(), one)?.parentId ?? null) : null;
            const title = one ? pageTitleOf(one) : '';
            const undo = one ? movePlan(getPages(), one, previousParentId) : null;
            setMoveSet(null);
            onMoveMany(ids, focus);
            ring.close();
            if (!one) { prompt.hide(); return; }
            prompt.show({
              title: COPY.graph.cards.movedTitle(title),
              buttons: [{
                label: COPY.common.undo,
                tone: 'primary',
                onPick: () => { if (undo.ok) onMove(undo.page); },
              }],
            });
            if (undoTimer) clearTimeout(undoTimer);
            undoTimer = setTimeout(() => { if (!prompt.open) return; prompt.hide(); }, UNDO_MS);
          },
        },
        {
          label: COPY.common.cancel,
          tone: 'quiet',
          onPick: () => { setMoveSet(null); prompt.hide(); ring.close(); },
        },
      ],
    });
  }

  function startMove(ids) {
    ring.close();
    setMoveSet(ids);
    moveCard();
  }

  // A group let go on a page is a real change to the tree, so the way back is
  // one tap for a few seconds: every page in it goes back under the parent it
  // had, in the place it had. It is the same card a single move offers.
  function movedManyCard(before, parentId) {
    if (!before.length) return;
    const name = parentId ? pageTitleOf(parentId) : COPY.common.home;
    prompt.show({
      title: COPY.graph.cards.movedManyTitle(before.length),
      hint: COPY.graph.cards.under(name),
      buttons: [{
        label: COPY.common.undo,
        tone: 'primary',
        onPick: () => { for (const page of before) onMove(page); },
      }],
    });
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { if (!prompt.open) return; prompt.hide(); }, UNDO_MS);
  }

  function pageTitleOf(id) {
    const page = pageOf(getPages(), id);
    return page ? pageTitle(page) : COPY.common.page;
  }

  function askDelete(id) {
    const title = pageTitleOf(id);
    if (isFixed(id)) { fixedCard(COPY.graph.cards.deleteTitle(title), id); return; }
    const hasChildren = getPages().some((page) => !page.deleted && page.parentId === id);
    if (!hasChildren) { onDelete(id, { cascade: false }); return; }
    prompt.show({
      title: COPY.graph.cards.deleteTitle(title),
      hint: COPY.graph.cards.deleteHasChildren,
      buttons: [
        { label: COPY.graph.cards.moveUp, onPick: () => onDelete(id, { cascade: false }) },
        { label: COPY.graph.cards.deleteAll, tone: 'danger', onPick: () => onDelete(id, { cascade: true }) },
        { label: COPY.common.cancel, tone: 'quiet', onPick: () => {} },
      ],
    });
  }

  // A whole group at once: the same delete, for every dot picked, and the same
  // rule about the pages under them.
  function askDeleteMany(ids) {
    const fixed = fixedIn(ids);
    if (fixed) { fixedCard(COPY.graph.cards.deleteManyTitle(ids.length), fixed); return; }
    prompt.show({
      title: COPY.graph.cards.deleteManyTitle(ids.length),
      hint: COPY.graph.cards.deleteManyHint,
      buttons: [
        { label: COPY.common.delete, tone: 'danger', onPick: () => { onDeleteMany(ids); bar.close(); } },
        { label: COPY.common.cancel, tone: 'quiet', onPick: () => {} },
      ],
    });
  }

  // Deleting a tag is asked about first, and it says what happens to the pages
  // that carry it: they are not deleted with it, they simply lose it. What that
  // should mean in the app - the pages keep their text and lose the label - is a
  // product decision, so the question names it instead of deciding it silently.
  function askDeleteTag(nodeId) {
    const tagId = nodeId.slice(TAG_PREFIX.length);
    const tag = getTags().find((item) => item.id === tagId) ?? null;
    if (!tag) return;
    const carriers = getPages().filter((page) => (page.tags ?? []).includes(tagId));
    const name = tagLabel(tag.name);
    prompt.show({
      title: COPY.graph.cards.deleteTagTitle(name),
      hint: carriers.length
        ? COPY.graph.cards.deleteTagOn(carriers.length)
        : COPY.graph.cards.deleteTagNone,
      buttons: [
        {
          label: COPY.common.delete,
          tone: 'danger',
          onPick: () => {
            onDeleteTag(tagId);
            prompt.show({
              title: COPY.graph.cards.deletedTagTitle(name),
              buttons: [{ label: COPY.common.undo, tone: 'primary', onPick: () => onRestoreTag(tag) }],
            });
            if (undoTimer) clearTimeout(undoTimer);
            undoTimer = setTimeout(() => { if (prompt.open) prompt.hide(); }, UNDO_MS);
          },
        },
        { label: COPY.common.cancel, tone: 'quiet', onPick: () => {} },
      ],
    });
  }

  return {
    askTag, moveCard, startMove, movedManyCard,
    askDelete, askDeleteMany, askDeleteTag,
  };
}
