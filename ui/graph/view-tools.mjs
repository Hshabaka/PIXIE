// PIXIE ui/graph/view-tools: the two things the picture can open over itself -
// the search card that finds a page by name, and the line a tap on Home opens
// for a quick note. What a jump and what a note mean stay with the view.
import { createSearchPanel } from './graph-search.mjs';
import { createQuickAdd } from './graph-quick-add.mjs';

export function createViewTools({
  getPages, getGraph, onStep, onJump, onSearchOpenChange, onQuickAdd, onQuickAddOpenChange,
}) {
  const search = createSearchPanel({
    getPages,
    getGraph,
    onStep,
    onJump,
    onOpenChange: onSearchOpenChange,
  });
  const quickAdd = createQuickAdd({
    onSave: onQuickAdd,
    onOpenChange: onQuickAddOpenChange,
  });
  return { search, quickAdd };
}
