// PIXIE features/local-state/restore-notice: what the app says when the
// saved copy on this device could not be read. One decision and one
// sentence, so the notice cannot promise a backup that was never written.
export const RESTORE_NOTICE_WITH_BACKUP =
  'PIXIE started with a fresh copy on this device. The unreadable copy stays in this browser as a backup, and nothing was uploaded over your pages.';
export const RESTORE_NOTICE_NO_BACKUP =
  'PIXIE started with a fresh copy on this device. This browser would not let PIXIE keep a backup of the unreadable copy, and nothing was uploaded over your pages.';

export function restoreNoticeText(backupKept) {
  return backupKept ? RESTORE_NOTICE_WITH_BACKUP : RESTORE_NOTICE_NO_BACKUP;
}

export function shouldShowRestoreNotice({ restoreNotice = false } = {}) {
  return restoreNotice === true;
}
