// PIXIE ui/graph/graph-prompt: the one question the graph asks, on a slim bar at
// the top of the picture. It carries a title (what is happening), a hint (what
// the finger should do) and the answers as small pills. Nothing else in the page
// changes while it is open, and it never covers more than its own two lines.
import { MARKS } from '../copy.mjs';
export function mountPrompt(container, { onChange = () => {} } = {}) {
  container.replaceChildren();
  const text = document.createElement('div');
  text.className = 'graph-prompt-text';
  const title = document.createElement('p');
  title.className = 'graph-prompt-title';
  const hint = document.createElement('p');
  hint.className = 'graph-prompt-hint';
  text.append(title, hint);
  const actions = document.createElement('div');
  actions.className = 'graph-prompt-actions';
  container.append(text, actions);
  container.hidden = true;
  let current = [];

  // Where the card stands: in the corner beside the bar, which is where the
  // picture keeps its notices, or in the middle of the screen when the question
  // is one he asked for by name (his note of 1 Jan: the tag card in the middle).
  function show({ title: heading, hint: line, buttons = [], place = 'corner' }) {
    container.classList.toggle('is-centre', place === 'centre');
    title.textContent = heading ?? '';
    hint.textContent = line ?? '';
    hint.hidden = !line;
    actions.replaceChildren();
    current = buttons;
    for (const button of buttons) {
      const element = document.createElement('button');
      element.type = 'button';
      // A tag's pill carries the tag's own colour: ringed and filled when the
      // page has it, a grey ring when it does not, so the card says at a glance
      // what the page carries before a finger touches anything.
      const state = button.active === true ? ' is-on' : button.active === false ? ' is-off' : '';
      element.className = `graph-prompt-btn${button.tone ? ` is-${button.tone}` : ''}${state}`;
      // An answer that cannot be taken is shown, not hidden: the card still
      // says what the move would do and why it cannot happen here.
      if (button.disabled) element.disabled = true;
      if (button.dot) {
        const dot = document.createElement('span');
        dot.className = 'graph-prompt-dot';
        dot.style.setProperty('--dot', button.dot);
        element.append(dot);
      }
      if (button.active === true) element.setAttribute('aria-pressed', 'true');
      // A tag's pill is written with its hash, and the hash has a mark of its
      // own: on a phone, where the card is a narrow strip, the hash steps aside
      // and the name alone still says which tag it is.
      const label = String(button.label ?? '');
      if (label.startsWith(MARKS.tagLead)) {
        const mark = document.createElement('span');
        mark.className = 'graph-prompt-hash';
        mark.textContent = MARKS.tagLead;
        element.append(mark, document.createTextNode(label.slice(MARKS.tagLead.length)));
      } else {
        element.textContent = label;
      }
      element.addEventListener('click', () => {
        // A pill that is a switch keeps the card open: several tags can be put
        // on or taken off in a row, and the card goes on saying what the page
        // carries now. Only a tap on the empty picture puts it away.
        if (button.active !== undefined) {
          const on = !element.classList.contains('is-on');
          element.classList.toggle('is-on', on);
          element.classList.toggle('is-off', !on);
          element.setAttribute('aria-pressed', String(on));
          button.onPick();
          return;
        }
        hide();
        button.onPick();
      });
      actions.append(element);
    }
    container.hidden = false;
    onChange();
  }

  function hide() {
    container.hidden = true;
    current = [];
    actions.replaceChildren();
    onChange();
  }

  return {
    element: container,
    show,
    hide,
    get open() { return !container.hidden; },
    get buttons() { return current; },
  };
}
