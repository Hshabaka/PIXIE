// PIXIE data: published-version probe for explicit update checks.
// Data owns the network fetch; UI only renders the result.
export async function fetchPublishedVersion(fetchFn = (...args) => globalThis.fetch(...args)) {
  try {
    const response = await fetchFn(
      `./app/app-version.mjs?pixie-update-check=${Date.now()}`,
      { cache: 'no-store' },
    );
    if (!response.ok) return null;
    return /APP_VERSION = '([^']+)'/.exec(await response.text())?.[1] ?? null;
  } catch { return null; }
}
