// PIXIE features/pages: Deleted pages presentation rules.
// Deleted pages stay listed here until restored or until the
// guarded cleanup finally removes their marker. This model only
// names rows and explains a cleanup outcome; the device and
// snapshot guards themselves stay in the lifecycle cleanup.
import { pageTitle, partitionVisiblePages } from './page-library.mjs';

export function deletedPageRows(pages, absentIds = []) {
  const absent = new Set(absentIds);
  return partitionVisiblePages(pages).deleted
    .filter((page) => !absent.has(page.id))
    .map((page) => ({
      id: page.id,
      title: pageTitle(page),
      date: page.date ?? null,
    }));
}

export function describeFinalDelete(result, page) {
  const title = page?.title || 'Page';
  if (!result || result.status === 'cancelled') {
    return `Final delete cancelled. "${title}" stays in Deleted pages.`;
  }
  if (result.removedPageIds?.includes(page.id)) {
    return `"${title}" was deleted permanently. Its marker and eligible delete record were removed after every active device applied the deletion and a snapshot covered it.`;
  }
  const blockers = result.blockers ?? {};
  const reasons = [];
  if (blockers.noActiveDevices) reasons.push('no active device is registered');
  if (blockers.snapshotMissing) {
    reasons.push(`no snapshot covers operation #${blockers.latestSeq} yet (latest snapshot covers #${blockers.snapshotSeq})`);
  }
  for (const device of blockers.lagging ?? []) {
    reasons.push(`${device.name} has applied op ${device.appliedOp} of ${device.latestSeq}`);
  }
  for (const failure of result.failures ?? []) {
    if (failure.pageId === page.id) reasons.push(`removal was not verified (${failure.reason})`);
  }
  if (!reasons.length && result.status === 'nothing') {
    reasons.push('its delete operation is not in the cleanup log yet; sync first, then try again');
  }
  if (!reasons.length) {
    reasons.push('cleanup did not prove this page eligible yet; sync every active device, create a snapshot, then try again');
  }
  return `Final delete blocked safely for "${title}": ${reasons.join('; ')}. Nothing was removed for this page; it stays restorable here.`;
}
