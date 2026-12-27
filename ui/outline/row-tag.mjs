// PIXIE ui/outline: tag chip on a row's title line.
// Color comes only from the model tag-color token mapped in
// Theme, the same token that colors the row dot.
export function createRowTag(tag) {
  const pill = document.createElement('span');
  pill.className = 'outline-tag';
  pill.dataset.tagColor = tag.colorToken;
  pill.textContent = `# ${tag.name}`;
  return pill;
}
