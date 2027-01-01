// PIXIE ui/app/note: one short line at the foot of the picture
// One short line at the foot of the picture, for the things a preview cannot do.
// It never takes a pointer and it goes away by itself.
export function createNote(stage) {
  let timer = 0;
  return function note(message) {
    let line = stage.querySelector('.preview-note');
    if (!line) {
      line = document.createElement('p');
      line.className = 'preview-note';
      stage.append(line);
    }
    line.textContent = message;
    line.hidden = false;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { line.hidden = true; }, 2400);
  };
}
