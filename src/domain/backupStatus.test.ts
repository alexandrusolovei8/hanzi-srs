import { describe, expect, it } from 'vitest';
import {
  BACKUP_REMINDER_DAYS,
  backupFileName,
  backupStatus,
  formatDaysAgo,
} from './backupStatus.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 30, 12);

describe('backupStatus', () => {
  it('is overdue when there was never an export', () => {
    expect(backupStatus(undefined, NOW)).toEqual({ kind: 'never', overdue: true });
  });

  it('counts whole 24-hour periods', () => {
    expect(backupStatus(NOW, NOW)).toEqual({ kind: 'exported', daysAgo: 0, overdue: false });
    expect(backupStatus(NOW - DAY + 1, NOW)).toMatchObject({ daysAgo: 0 });
    expect(backupStatus(NOW - DAY, NOW)).toMatchObject({ daysAgo: 1 });
    expect(backupStatus(NOW - 3.5 * DAY, NOW)).toMatchObject({ daysAgo: 3 });
  });

  it(`alerts once ${String(BACKUP_REMINDER_DAYS)} days have passed`, () => {
    expect(backupStatus(NOW - 7 * DAY + 1, NOW).overdue).toBe(false);
    expect(backupStatus(NOW - 7 * DAY, NOW).overdue).toBe(true);
    expect(backupStatus(NOW - 30 * DAY, NOW).overdue).toBe(true);
    expect(backupStatus(NOW - 2 * DAY, NOW, 2).overdue).toBe(true);
  });

  it('treats an export time in the future (clock changed) as today', () => {
    expect(backupStatus(NOW + 5 * DAY, NOW)).toEqual({
      kind: 'exported',
      daysAgo: 0,
      overdue: false,
    });
  });
});

describe('formatDaysAgo', () => {
  it('reads naturally', () => {
    expect(formatDaysAgo(0)).toBe('today');
    expect(formatDaysAgo(1)).toBe('1 day ago');
    expect(formatDaysAgo(12)).toBe('12 days ago');
  });
});

describe('backupFileName', () => {
  it('uses the local date in the given time zone', () => {
    const lateUtc = Date.UTC(2026, 10, 30, 23, 30);
    expect(backupFileName(lateUtc, 'UTC')).toBe('hanzi-srs-backup-2026-11-30.json');
    expect(backupFileName(lateUtc, 'Asia/Shanghai')).toBe('hanzi-srs-backup-2026-12-01.json');
  });
});
