// PIXIE ui/page/page-home: the way back to Home
// The page's way back to Home: Ultima's own animated mark, the same one the
// picture wears at its foot, standing in the bottom corner of every page (his note
// of 31 Dec). It is the way out of a page from anywhere in it. Since the rail went
// it rides at the bar's right end - still the page's bottom corner, and now clear of
// the rows and of the bar however wide the page is (his note of 1 Jan, third
// round).
import { COPY } from '../copy.mjs';
import { createHomeNetwork } from '../graph/home-network.mjs';

// The box the mark stands in, and the radius that draws it to that box: the mark
// is drawn at a little under three times the radius it is given. His note of 31
// Dec, third round: the mark came out a third too big, so the box is 30% smaller
// and the glyph with it.
const BOX = 50;
const RADIUS = BOX / 3.4;

function motionOff() {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

export function createPageHome({ reducedMotion = motionOff, onHome }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'page-home';
  button.setAttribute('aria-label', COPY.shell.page.home);
  button.title = COPY.shell.page.home;
  const network = createHomeNetwork({
    reducedMotion,
    // The mark is not standing on a dot here: it stands in its own box, so its
    // place is the middle of that box and it never asks the picture anything.
    spot: () => ({ x: BOX / 2, y: BOX / 2, r: RADIUS }),
  });
  button.append(network.element);
  button.addEventListener('click', () => onHome());
  // The mark starts its clock only once it stands somewhere: before it is on the
  // page it stays out of the way, so it is asked to stand on the next frame, when
  // the screen it belongs to is on the page.
  const kick = requestAnimationFrame(() => network.sync());
  return {
    element: button,
    destroy: () => {
      cancelAnimationFrame(kick);
      network.destroy();
    },
  };
}
