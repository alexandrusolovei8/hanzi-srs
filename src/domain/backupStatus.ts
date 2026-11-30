// How old the last backup is, for the "Last backup: N days ago" reminder (iOS may evict PWA storage,
// so the export must stay visible). Pure: the caller passes the stored time and `now`.

/** Remind the user once this many days have passed since the last export (or if there was none). */
export const BACKUP_REMINDER_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type BackupStatus =
  | { readonly kind: 'never'; readonly overdue: true }
  | { readonly kind: 'exported'; readonly daysAgo: number; readonly overdue: boolean };

/**
 * Whole days since the last export (24 h periods, so "1 day ago" means at least 24 h). A stored
 * time in the future (device clock changed) counts as 0 days, not as a negative age.
 */
export function backupStatus(
  lastExportAt: number | undefined,
  now: number,
  reminderDays: number = BACKUP_REMINDER_DAYS,
): BackupStatus {
  if (lastExportAt === undefined) return { kind: 'never', overdue: true };
  const daysAgo = Math.max(0, Math.floor((now - lastExportAt) / DAY_MS));
  return { kind: 'exported', daysAgo, overdue: daysAgo >= reminderDays };
}

/** "today", "1 day ago", "N days ago". */
export function formatDaysAgo(daysAgo: number): string {
  if (daysAgo === 0) return 'today';
  return daysAgo === 1 ? '1 day ago' : `${String(daysAgo)} days ago`;
}

/** File name with the local date of `now`, e.g. `hanzi-srs-backup-2026-11-30.json`. */
export function backupFileName(now: number, timeZone: string): string {
  // en-CA formats dates as YYYY-MM-DD.
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return `hanzi-srs-backup-${date}.json`;
}
