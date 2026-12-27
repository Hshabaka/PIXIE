// PIXIE ui/outline: parent-child connector component.
// Geometry is Theme-owned: a straight vertical line, a
// quarter-circle elbow, then a straight horizontal line into
// the row dot. Changing connector color/width/elbow radius is
// one Theme token; changing its shape is this file only.
export function createConnector(row) {
  const connector = document.createElement('span');
  connector.className = 'outline-connector';
  connector.setAttribute('aria-hidden', 'true');
  if (row.depth === 0) return connector;
  connector.dataset.first = row.isFirst ? 'true' : 'false';
  connector.dataset.last = row.isLast ? 'true' : 'false';
  for (const [index, continues] of (row.guides ?? []).entries()) {
    if (!continues) continue;
    const guide = document.createElement('span');
    guide.className = `outline-guide outline-guide-${Math.min(index, 11)}`;
    connector.append(guide);
  }
  for (const part of ['vertical', 'elbow', 'horizontal']) {
    const segment = document.createElement('span');
    segment.className = `outline-connector-${part}`;
    connector.append(segment);
  }
  return connector;
}
