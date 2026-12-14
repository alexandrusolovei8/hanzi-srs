import { useEffect, useState } from 'react';
import { backupStatus, formatDaysAgo, type BackupStatus } from '../../domain/backupStatus.ts';
import type { Clock } from '../../domain/clock.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { menuStatus, MENU_ROW, MENU_ROW_ATTENTION } from '../../ui/menu.ts';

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
      className={`${MENU_ROW} ${status?.overdue ? MENU_ROW_ATTENTION : ''}`}
    >
      <span>Backup</span>
      {status && (
        <span className={menuStatus(status.overdue)}>
          {/* Screen readers read the whole button as one name: "Backup, Last backup: …". */}
          <span className="sr-only">, </span>
          {status.overdue && <span aria-hidden="true">⚠ </span>}
          {statusText(status)}
        </span>
      )}
    </button>
  );
}
