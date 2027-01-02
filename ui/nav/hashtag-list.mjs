// PIXIE ui/nav/hashtag-list: the hashtag filter list the mobile Hashtags mode
// shows. One row per hashtag with its colour dot and page count. Rendering
// only; picking a row is the caller's filter. Long lists draw one
// window plus a reveal sentinel (ui/windowed-list).
import { rowsSignature, windowLimit, windowSentinel } from '../windowed-list.mjs';

export function renderHashtagList(container, { hashtags, selectedId }, onPick) {
  if (!container) return;
  const limit = windowLimit(container, 'hashtags', 'hashtags', hashtags.length, {
    ensureIndex: hashtags.findIndex((tag) => tag.id === selectedId),
    rerender: () => renderHashtagList(container, { hashtags, selectedId }, onPick),
  });
  const signature = [
    rowsSignature(hashtags, (tag) => [tag.id, tag.name, tag.color ?? '', tag.count].join('\u0001')),
    selectedId ?? '', limit,
  ].join('|');
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  const fragment = document.createDocumentFragment();
  if (!hashtags.length) {
    const empty = document.createElement('li');
    empty.className = 'sb-empty';
    empty.textContent = 'No hashtags yet. Add one to a page first.';
    fragment.append(empty);
    container.replaceChildren(fragment);
    return;
  }
  for (const tag of hashtags.slice(0, limit)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sb-row';
    if (tag.id === selectedId) button.classList.add('is-active');
    const dot = document.createElement('span');
    dot.className = 'sb-dot';
    if (tag.color) dot.dataset.tagColor = tag.color;
    const name = document.createElement('span');
    name.className = 'sb-name';
    name.textContent = `#${tag.name.replace(/^#/, '')}`;
    const count = document.createElement('span');
    count.className = 'sb-count';
    count.textContent = String(tag.count);
    button.append(dot, name, count);
    button.addEventListener('click', () => onPick(tag.id));
    item.append(button);
    fragment.append(item);
  }
  if (limit < hashtags.length) {
    const item = document.createElement('li');
    item.append(windowSentinel(container, 'hashtags', {
      shown: limit, total: hashtags.length, label: 'hashtags',
    }));
    fragment.append(item);
  }
  container.replaceChildren(fragment);
}
