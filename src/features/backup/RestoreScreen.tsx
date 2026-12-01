import { useEffect, useId, useState } from 'react';
import { readBackupFile, type BackupPreview, type ImportSummary } from '../../db/backup/backup.ts';
import { describeBackupError } from '../../db/backup/messages.ts';
import type { DeviceDataCounts, Repositories } from '../../db/repositories/index.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import type { SaveBarrier } from '../review/saveBarrier.ts';

type State =
  | { readonly step: 'choose' }
  | {
      readonly step: 'confirm';
      readonly fileName: string;
      readonly text: string;
      readonly preview: BackupPreview;
    }
  | {
      readonly step: 'done';
      /** What the confirm step showed (active rows only), so the numbers match after restoring. */
      readonly preview: BackupPreview;
      readonly summary: ImportSummary;
    };

export interface RestoreScreenProps {
  readonly backup: Repositories['backup'];
  readonly onClose: () => void;
  /** The app's time zone for the backup date (like the Merge screen); the browser's if absent. */
  readonly timeZone?: string | undefined;
  /**
   * Waits for a pending rating save before touching data (SPEC §5 "Review session").
   * TODO(M4b): not used yet.
   */
  readonly saveBarrier?: SaveBarrier | undefined;
}

/**
 * Choose a backup file → see what it contains → confirm explicitly that it REPLACES all data on
 * this device → restore (one transaction: on failure the current data stays).
 */
export default function RestoreScreen({ backup, onClose, timeZone }: RestoreScreenProps) {
  const id = useId();
  const [state, setState] = useState<State>({ step: 'choose' });
  const [device, setDevice] = useState<DeviceDataCounts>();
  const [deviceFailed, setDeviceFailed] = useState(false);
  /** Bumped by "Try again" to count the current data again. */
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string>();
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    backup.deviceCounts().then(
      (counts) => {
        if (!active) return;
        setDevice(counts);
        setDeviceFailed(false);
      },
      () => {
        if (active) setDeviceFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [backup, attempt]);

  async function handleFile(file: File) {
    setBusy(true);
    setError(undefined);
    try {
      const text = await readBackupFile(file);
      if (!text.ok) {
        setError(describeBackupError(text.error));
        return;
      }
      const preview = backup.preview(text.value);
      if (!preview.ok) {
        setError(describeBackupError(preview.error));
        return;
      }
      setUnderstood(false);
      setState({ step: 'confirm', fileName: file.name, text: text.value, preview: preview.value });
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore(text: string, preview: BackupPreview) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await backup.restore(text);
      if (result.ok) setState({ step: 'done', preview, summary: result.value });
      else setError(describeBackupError(result.error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex w-full flex-col gap-5">
      <ScreenHeader title="Restore backup" titleId={`${id}-title`} onBack={onClose} />

      {state.step === 'choose' && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-file`} className="font-semibold">
            Backup file (.json)
          </label>
          <input
            id={`${id}-file`}
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              // Clear it so picking the same file again (after fixing it) fires onChange again.
              e.currentTarget.value = '';
              if (file) void handleFile(file);
            }}
            className="block w-full text-base file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-neutral-200 file:px-4 file:font-medium dark:file:bg-neutral-700 dark:file:text-neutral-100"
          />
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            Choose a file created with &quot;Export backup&quot;. Nothing changes until you confirm.
          </p>
        </div>
      )}

      {state.step === 'confirm' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-neutral-400 p-3">
            <p className="font-semibold">{state.fileName}</p>
            <p className="text-sm">
              Created {new Date(state.preview.exportedAt).toLocaleString(undefined, { timeZone })}
            </p>
            <ul className="mt-2 list-disc pl-5">
              <li>Decks: {state.preview.decks}</li>
              <li>Words: {state.preview.words}</li>
              <li>Cards: {state.preview.cards}</li>
              <li>Reviews: {state.preview.reviewLogs}</li>
            </ul>
          </div>
          <div
            role="alert"
            className="rounded-lg border-2 border-red-700 p-3 text-red-900 dark:text-red-200"
          >
            <p className="font-semibold">This replaces ALL data on this device.</p>
            {deviceFailed && !device && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <p>The data on this device could not be counted.</p>
                <button
                  type="button"
                  onClick={() => {
                    setAttempt((n) => n + 1);
                  }}
                  className="min-h-11 touch-manipulation rounded-lg border border-current px-4 font-medium"
                >
                  Try again
                </button>
              </div>
            )}
            {device && (
              <p className="mt-1 text-sm">
                Your current {device.words} words and {device.reviewLogs} reviews will be deleted
                and cannot be recovered unless you exported them.
              </p>
            )}
          </div>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => {
                setUnderstood(e.currentTarget.checked);
              }}
              className="size-6 shrink-0"
            />
            <span>I understand that all data on this device will be replaced.</span>
          </label>
          <button
            type="button"
            disabled={!understood || busy}
            onClick={() => void handleRestore(state.text, state.preview)}
            className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Restoring…' : 'Replace all data'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setError(undefined);
              setState({ step: 'choose' });
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Choose another file
          </button>
        </div>
      )}

      {state.step === 'done' && (
        <div className="flex flex-col gap-4">
          <div role="status" className="rounded-lg border-2 border-green-700 p-3">
            <p className="font-semibold">✓ Backup restored</p>
            <ul className="mt-1 list-disc pl-5">
              <li>Words: {state.preview.words}</li>
              <li>Cards: {state.preview.cards + state.summary.generatedCards}</li>
              <li>Reviews: {state.preview.reviewLogs}</li>
            </ul>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white"
          >
            Done
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border-2 border-red-700 p-3 text-red-900 dark:text-red-200"
        >
          <p className="font-semibold">✕ Nothing was restored</p>
          <p className="mt-1">{error}</p>
        </div>
      )}
    </section>
  );
}
