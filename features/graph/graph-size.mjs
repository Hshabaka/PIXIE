// PIXIE features/graph: when a mounted canvas has to be measured again. A
// graph measured while its card was hidden comes back at the 1x1 fallback
// size, and nothing redraws it until a fresh measurement and fit run, which is
// why leaving the graph and returning used to need a page refresh.
export function needsResize(backingPixels, clientPixels, ratio = 1) {
  if (!(clientPixels > 0) || !(ratio > 0)) return false;
  return Math.abs(backingPixels - Math.round(clientPixels * ratio)) > 1;
}
