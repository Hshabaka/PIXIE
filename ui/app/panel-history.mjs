// PIXIE ui/app/panel-history: panels as steps in the browser history
// The page screen and its sheets are steps in the browser's own history, so a
// phone's back gesture and a mouse's Back button walk them the way the Back mark
// does instead of leaving the page for Home. One entry per layer that a step can
// close: a page of the walk, a sheet standing over it.
//
// Two directions have to stay counted. What the browser walks back, the screen
// gives back (consumed). What the screen closes itself - the Back mark, the Home
// mark, Cancel - it also takes off the history (drop), so the next press of Back
// is a real step and not a silent one. A popstate that answers our own drop is
// not a press of Back (oweBack).

// How long a drop waits for the browser to hand its entries back. Past this the
// count is cleared rather than left to swallow a real press of Back.
const OWED_MS = 900;

export function createOverlayHistory() {
  let layers = 0; // entries this screen has standing in the history
  let owed = 0; // entries we asked the browser to walk back for us
  let timer = 0;

  function settle() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { owed = 0; }, OWED_MS);
  }

  function drop(count = 1) {
    const n = Math.min(count, layers);
    if (!n) return;
    layers -= n;
    owed += n;
    settle();
    window.history.go(-n);
  }

  return {
    // A layer stands: a page of the walk, or a sheet over one.
    push() {
      layers += 1;
      window.history.pushState({ pixiePage: layers }, '');
    },
    // The browser has already walked one entry back: nothing to ask of it.
    consumed() {
      if (layers > 0) layers -= 1;
    },
    // The screen closes a layer itself: its entry comes off the history too.
    drop,
    dropAll() {
      drop(layers);
    },
    // A step closed something that had no entry of its own (the insert menu, the
    // When panel): the browser has already walked one entry back, so one goes
    // back on and the position stays where it was.
    restore() {
      if (!layers) return;
      window.history.pushState({ pixiePage: layers }, '');
    },
    // A popstate that answers one of our own drops is not a press of Back.
    oweBack() {
      if (!owed) return false;
      owed -= 1;
      return true;
    },
    get depth() { return layers; },
  };
}
