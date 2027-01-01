// PIXIE ui/pages/page-line-bar: the small bar that stands under the one line he
// has marked.
//
// His note of 1 Jan, fourth round: the shape he approved on the mockup's fourth
// pass. Five controls and nothing else - out, in, delete in the middle, up, down -
// centred under the line, with no fill and no frame behind them, thin chevrons
// rather than heavy arrows, and colours soft enough to read past. A second line
// marked and the bar steps aside: the delete that takes them all stands in the bar
// at the foot instead (see page-composer.mjs).
//
// The bar only draws itself and says what its two arrows mean; what a press does
// is the page screen's, which is where every edit of a page already lives.
import { COPY } from '../copy.mjs';
import { createIcon } from '../icons.mjs';

// The five controls, in the order they stand: out, in, delete, up, down.
const CONTROLS = [
  { name: 'outdent', icon: 'back', label: COPY.shell.page.selection.outdent, comment: COPY.shell.page.selection.commentOut },
  { name: 'indent', icon: 'forward', label: COPY.shell.page.selection.indent, comment: COPY.shell.page.selection.commentIn },
  { name: 'delete', icon: 'delete', label: COPY.shell.page.selection.deletePicked, isDelete: true },
  { name: 'up', icon: 'chevronUp', label: COPY.shell.page.selection.up },
  { name: 'down', icon: 'chevron', label: COPY.shell.page.selection.down },
];

export function createLineBar({ onAction }) {
  const bar = document.createElement('div');
  bar.className = 'page-line-bar';
  bar.setAttribute('role', 'toolbar');
  const buttons = new Map();
  for (const control of CONTROLS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `page-line-bar-btn${control.isDelete ? ' is-delete' : ''}`;
    button.dataset.action = control.name;
    button.setAttribute('aria-label', control.label);
    button.append(createIcon(control.icon));
    button.addEventListener('click', (event) => {
      // The press is the bar's: it must not fall through to the line behind it.
      event.stopPropagation();
      onAction(control.name);
    });
    buttons.set(control.name, button);
    bar.append(button);
  }

  // What is in hand says what the two arrows do: a line moves in and out among the
  // lines around it, a comment moves in and out under the line it hangs from.
  bar.setKind = (kind) => {
    const comment = kind === 'comment';
    for (const control of CONTROLS) {
      if (control.comment) {
        buttons.get(control.name).setAttribute('aria-label', comment ? control.comment : control.label);
      }
    }
  };
  bar.setKind('line');
  return bar;
}
