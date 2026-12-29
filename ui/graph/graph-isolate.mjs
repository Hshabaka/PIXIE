// PIXIE ui/graph/graph-isolate: the two things a mount needs to hide what
// ISOLATE leaves out. The set itself is pure and lives in
// features/graph/graph-isolation; this file turns it into the node ids the
// drawing and the physics skip, and into the object the snapshot reports.
import { isolationSet } from '../../features/graph/graph-isolation.mjs';

export function isolateFor(nodes, edges, seedId) {
  if (!seedId) return null;
  return { seed: seedId, ...isolationSet(nodes, edges, seedId) };
}

export function hiddenIds(nodes, isolated) {
  if (!isolated) return null;
  const keep = new Set(isolated.keys);
  return new Set(nodes.map((node) => node.id).filter((id) => !keep.has(id)));
}
