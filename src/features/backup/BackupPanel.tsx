import { useEffect, useState } from 'react';
import { backupStatus, formatDaysAgo } from '../../domain/backupStatus.ts';
import type { Clock } from '../../domain/clock.ts';
import type { BackupFile, Repositories } from '../../db/repositories/index.ts';
import { shareOrDownload, type ShareOutcome } from '../../platform/share.ts';
import type { SaveBarrier } from '../review/saveBarrier.ts';

export type ShareFile = (file: File, options: { retry: boolean }) => Promise<ShareOutcome>;

interface Props {
  readonly backup: Repositories['backup'];
  readonly clock: Clock;
  readonly timeZone: string;
  readonly onRestore: () => void;
  readonly onMerge: () => void;
  /** Injectable for tests; the share sheet with a download fallback by default. */
  readonly share?: ShareFile | undefined;
  /**
   * Waits for a pending rating save before touching data (SPEC §5 "Review session").
   * TODO(M4b): not used yet.
   */
  readonly saveBarrier?: SaveBarrier | undefined;
}

const OUTCOME_MESSAGES: Record<Exclude<ShareOutcome, 'needs-tap'>, string> = {
  shared: 'Backup saved.',
  downloaded: 'Backup downloaded. Keep the file somewhere safe, like Files or iCloud Drive.',
  cancelled: 'Export cancelled. No backup was saved.',
};

/**
 * Export button + "Last backup" reminder (iOS can evict PWA storage, so this stays on the home
 * screen) + the ways to the restore (replace) and merge (combine) screens.
 */
export function BackupPanel({
  backup,
  clock,
  timeZone,
  onRestore,
  onMerge,
  share = shareOrDownload,
}: Props) {
  const [lastExportAt, setLastExportAt] = useState<{ value: number | undefined }>();
  const [readFailed, setReadFailed] = useState(false);
  /** Bumped by "Try again" to run the effect again. */
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<BackupFile>();
  const [message, setMessage] = useState<string>();

  useEffect(() => {
    let active = true;
    backup.lastExportAt().then(
      (value) => {
        if (!active) return;
        setLastExportAt({ value });
        setReadFailed(false);
      },
      () => {
        if (active) setReadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [backup, attempt]);

  async function deliver(file: BackupFile, retry: boolean) {
    const outcome = await share(new File([file.json], file.name, { type: 'application/json' }), {
      retry,
    });
    if (outcome === 'needs-tap') {
      setPending(file);
      setMessage('Backup ready. Tap "Save backup file" to choose where to keep it.');
      return;
    }
    setPending(undefined);
    if (outcome === 'cancelled') {
      setMessage(OUTCOME_MESSAGES.cancelled);
      return;
    }
    // The file already left the app: a failure to store the date must not read as a failed backup.
    try {
      await backup.markExported(file);
      setLastExportAt({ value: file.exportedAt });
      setMessage(OUTCOME_MESSAGES[outcome]);
    } catch {
      setMessage(
        `${OUTCOME_MESSAGES[outcome]} The reminder date could not be stored, so "Last backup" may look older than it is.`,
      );
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(undefined);
    try {
      await action();
    } catch {
      setMessage('The backup could not be created. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const status = lastExportAt && backupStatus(lastExportAt.value, clock.now());

  return (
    <section
      aria-labelledby="backup-title"
      className={`flex w-full flex-col gap-3 rounded-xl border-2 p-4 text-left ${
        status?.overdue ? 'border-amber-600' : 'border-neutral-300 dark:border-neutral-700'
      }`}
    >
      <h2 id="backup-title" className="text-lg font-semibold">
        Backup
      </h2>
      {readFailed && !status && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <p>Last backup: could not be read.</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Try again
          </button>
        </div>
      )}
      {status && (
        <p>
          Last backup:{' '}
          <strong>{status.kind === 'never' ? 'never' : formatDaysAgo(status.daysAgo)}</strong>
          {status.overdue && (
            <span className="mt-1 block text-sm text-amber-800 dark:text-amber-300">
              ⚠ Export a backup now: the iPhone can delete app data, and only a backup file brings
              it back.
            </span>
          )}
        </p>
      )}
      {pending ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => deliver(pending, true))}
          className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
        >
          Save backup file
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(async () => deliver(await backup.createFile(timeZone), false))}
          className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Exporting…' : 'Export backup'}
        </button>
      )}
      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {message}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onRestore}
          aria-describedby="backup-restore-help"
          className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-3 font-medium"
        >
          Restore backup…
        </button>
        <button
          type="button"
          onClick={onMerge}
          aria-describedby="backup-merge-help"
          className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-3 font-medium"
        >
          Merge backup…
        </button>
        <p id="backup-restore-help" className="text-sm text-neutral-600 dark:text-neutral-300">
          Replaces all data on this device.
        </p>
        <p id="backup-merge-help" className="text-sm text-neutral-600 dark:text-neutral-300">
          Combines a backup with this device&apos;s data.
        </p>
      </div>
      <p className="text-sm text-neutral-600 dark:text-neutral-300">
        To sync two devices, merge in both directions: export on each one and merge it on the other.
      </p>
    </section>
  );
}
