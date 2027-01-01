// PIXIE features/graph/graph-layout: where the picture starts. Ultima's own
// starting spread, unchanged: dot i goes on a golden-angle spiral at
// 14 * sqrt(i + 1) from the middle, which is even in every direction and grows
// as dots are added.
const GOLDEN = 2.399963;
const SPIRAL = 14;

export function initialLayout(nodes) {
  const positions = new Map();
  nodes.forEach((node, index) => {
    const angle = index * GOLDEN;
    const reach = SPIRAL * Math.sqrt(index + 1);
    positions.set(node.id, {
      x: Math.cos(angle) * reach,
      y: Math.sin(angle) * reach,
    });
  });
  return { positions };
}
