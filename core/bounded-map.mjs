// PIXIE core: bounded parallel map.
// One implementation for lifecycle and mirror work: results keep
// input order, at most `limit` workers run at once, and a worker
// failure rejects the whole map (callers that collect per-item
// failures wrap their own worker).
export async function mapBounded(items, worker, limit = 4) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
