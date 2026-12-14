import { useEffect, useState } from 'react';
import { backupStatus, formatDaysAgo, type BackupStatus } from '../../domain/backupStatus.ts';
import type { Clock } from '../../domain/clock.ts';
import type { Repositories } from '../../db/repositories/index.ts';

interface Props {
  readonly backup: Pick<Repositories['backup'], 'lastExportAt'>;
  readonly clock: Clock;
  /** Opens the backup screen (export, restore, merge). */
  readonly onOpen: () => void;
}

function statusText(status: BackupStatus): string {
  return `Last backup: ${status.kind === 'never' ? 'never' : formatDaysAgo(status.daysAgo)}`;
}

/**
 * Home's compact way into the backup screen. It keeps the "Last backup" reminder in sight (iOS can
 * evict PWA storage, and only a backup file brings the data back) and turns amber once overdue.
 * If the date cannot be read, the button still opens the screen, which shows the error.
 */
export function BackupShortcut({ backup, clock, onOpen }: Props) {
  const [status, setStatus] = useState<BackupStatus>();

  useEffect(() => {
    let active = true;
    backup.lastExportAt().then(
      (value) => {
        if (active) setStatus(backupStatus(value, clock.now()));
      },
      () => {
        if (active) setStatus(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [backup, clock]);

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex min-h-11 touch-manipulation items-center justify-between gap-2 rounded-lg border px-3 py-1 text-left ${
        status?.overdue
          ? 'border-2 border-amber-600 text-amber-800 dark:text-amber-300'
          : 'border-neutral-500'
      }`}
    >
      <span className="font-medium">Backup</span>
      {status && (
        <span className="text-sm">
          {/* Screen readers read the whole button as one name: "Backup, Last backup: …". */}
          <span className="sr-only">, </span>
          {status.overdue && <span aria-hidden="true">⚠ </span>}
          {statusText(status)}
        </span>
      )}
    </button>
  );
}
