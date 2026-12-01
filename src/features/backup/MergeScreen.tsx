import { useEffect, useId, useRef, useState } from 'react';
import { readBackupFile } from '../../db/backup/backup.ts';
import { describeBackupError } from '../../db/backup/messages.ts';
import type { ChangesSince, TableChanges } from '../../domain/merge.ts';
import type {
  MergePreview,
  MergeSummary,
  Repositories,
  UndoInfo,
} from '../../db/repositories/index.ts';
import { shareOrDownload } from '../../platform/share.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import type { ShareFile } from './BackupPanel.tsx';
import type { SaveBarrier } from '../review/saveBarrier.ts';

type State =
  | { readonly step: 'choose' }
  | {
      readonly step: 'confirm';
      readonly fileName: string;
      readonly text: string;
      readonly preview: MergePreview;
    }
  | { readonly step: 'done'; readonly summary: MergeSummary };

export interface MergeScreenProps {
  readonly backup: Repositories['backup'];
  readonly timeZone: string;
  readonly onClose: () => void;
  /** Injectable for tests; the share sheet with a download fallback by default. */
  readonly share?: ShareFile | undefined;
  /**
   * Waits for a pending rating save before touching data (SPEC §5 "Review session").
   * TODO(M4b): not used yet.
   */
  readonly saveBarrier?: SaveBarrier | undefined;
}

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;

/** "2 new, 1 updated, 5 unchanged" — only the parts that are not zero. */
function describeChanges(
  c: TableChanges,
  labels: Partial<Record<keyof TableChanges, string>> = {},
) {
  const parts = (['added', 'updated', 'restored', 'deleted', 'unchanged'] as const)
    .filter((k) => c[k] > 0)
    .map((k) => `${String(c[k])} ${labels[k] ?? (k === 'added' ? 'new' : k)}`);
  return parts.length > 0 ? parts.join(', ') : 'none';
}

/** How many hanzi a warning lists before "and N more". */
const MAX_LISTED_HANZI = 10;

/** What a failed action did not do: the heading and the explanation of the error box. */
interface Failure {
  readonly title: string;
  readonly text: string;
}

const DATA_UNCHANGED = '✕ Nothing was changed';

function listHanzi(hanzi: readonly string[]): string {
  const shown = hanzi.slice(0, MAX_LISTED_HANZI).join(', ');
  const more = hanzi.length - MAX_LISTED_HANZI;
  return more > 0 ? `${shown} and ${String(more)} more` : shown;
}

/** Ids of the words the preview says a merge would make inactive or hide. */
function hiddenWordIds(preview: MergePreview): string[] {
  const d = preview.diagnostics;
  return [...d.studiedWordsDeactivated, ...d.wordsHiddenByDeletedCopy].map((w) => w.id);
}

/** Words the user may lose sight of: merging them needs an extra confirmation. */
function hidesWords(preview: MergePreview): boolean {
  const d = preview.diagnostics;
  return d.studiedWordsDeactivated.length + d.wordsHiddenByDeletedCopy.length > 0;
}

/** Things worth a second look before merging (SPEC §5 "Merge"). */
function warningsOf(preview: MergePreview): string[] {
  const { diagnostics: d, changes, futureRows } = preview;
  const list: string[] = [];
  if (!preview.undoAvailable) {
    list.push(
      'Some data on this device is damaged, so a copy of it cannot be kept: "Undo merge" will not be available after this merge. Export a backup first if you want to keep the current data.',
    );
  }
  if (futureRows.incoming + futureRows.local > 0) {
    const where = [
      futureRows.incoming > 0 ? `${String(futureRows.incoming)} in the file` : '',
      futureRows.local > 0 ? `${String(futureRows.local)} on this device` : '',
    ].filter((s) => s !== '');
    list.push(
      `${plural(futureRows.incoming + futureRows.local, 'item')} (${where.join(', ')}) ${futureRows.incoming + futureRows.local === 1 ? 'is' : 'are'} dated more than a day in the future. Check the date and time of both devices: future changes win every later merge.`,
    );
  }
  const studied = d.studiedWordsDeactivated;
  if (studied.length > 0) {
    list.push(
      `${plural(studied.length, 'studied word')} will become inactive because a more recently changed copy of ${studied.length === 1 ? 'it' : 'each'} exists: ${listHanzi(studied.map((w) => w.hanzi))}. ${studied.length === 1 ? 'Its' : 'Their'} reviews stay in the history but ${studied.length === 1 ? 'its' : 'their'} progress is no longer used.`,
    );
  }
  const hidden = d.wordsHiddenByDeletedCopy;
  if (hidden.length > 0) {
    list.push(
      `${plural(hidden.length, 'word')} will be hidden on both devices because a copy of ${hidden.length === 1 ? 'it' : 'each'} was deleted more recently: ${listHanzi(hidden.map((w) => w.hanzi))}.`,
    );
  }
  if (d.cascadeDeletedWords > 0) {
    list.push(
      `${plural(d.cascadeDeletedWords, 'word')} will be deleted because ${d.cascadeDeletedWords === 1 ? 'its' : 'their'} deck was deleted.`,
    );
  }
  if (d.duplicateWordGroups > 0) {
    list.push(
      `${plural(d.duplicateWordGroups, 'word')} ${d.duplicateWordGroups === 1 ? 'was' : 'were'} added on both devices: the most recently changed copy is kept.`,
    );
  }
  if (d.duplicateCardGroups > 0) {
    list.push(
      `${plural(d.duplicateCardGroups, 'card')} ${d.duplicateCardGroups === 1 ? 'exists' : 'exist'} on both devices as separate copies: the most recently reviewed copy is kept; reviews of both are kept.`,
    );
  }
  if (d.cardsReviewedOnBoth > 0) {
    list.push(
      `${plural(d.cardsReviewedOnBoth, 'card')} ${d.cardsReviewedOnBoth === 1 ? 'was' : 'were'} reviewed on both devices: ${d.cardsReviewedOnBoth === 1 ? 'it keeps' : 'each keeps'} the state of its latest review, the other device’s progress on it is replaced (all reviews are kept in the history).`,
    );
  }
  if (changes.cards.deleted > 0) {
    list.push(`${plural(changes.cards.deleted, 'card')} on this device will become inactive.`);
  }
  return list;
}

/** "Changes made since the merge will be lost: 3 reviews, 2 words added or changed." */
function describeChangesSince(c: ChangesSince): string {
  const parts = [
    c.reviews > 0 ? plural(c.reviews, 'review') : '',
    c.words > 0 ? plural(c.words, 'word') : '',
    c.cards > 0 ? plural(c.cards, 'card') : '',
    c.decks > 0 ? plural(c.decks, 'deck') : '',
  ].filter((p) => p !== '');
  return parts.length > 0
    ? `Changes made since the merge will be lost: ${parts.join(', ')} added or changed.`
    : 'Nothing was changed since the merge.';
}

function ChangeList({ changes }: { readonly changes: MergeSummary['changes'] }) {
  return (
    <ul className="mt-2 list-disc pl-5">
      <li>Decks: {describeChanges(changes.decks)}</li>
      <li>Words: {describeChanges(changes.words)}</li>
      <li>Cards: {describeChanges(changes.cards, { deleted: 'inactive' })}</li>
      <li>Reviews: {changes.reviewLogsAdded} new</li>
    </ul>
  );
}

/**
 * Choose a backup file → see what merging it changes → confirm → merge (one transaction; a copy of
 * the current data is kept first). While that copy exists, the merge can be undone.
 */
export default function MergeScreen({
  backup,
  timeZone,
  onClose,
  share = shareOrDownload,
}: MergeScreenProps) {
  const id = useId();
  const [state, setState] = useState<State>({ step: 'choose' });
  const [error, setErrorState] = useState<Failure>();
  /** Most failures are about data (merge, undo, the file): nothing was changed. */
  const setError = (text?: string, title = DATA_UNCHANGED) => {
    setErrorState(text === undefined ? undefined : { title, text });
  };
  const [checked, setChecked] = useState(false);
  /** Second confirmation, only when the merge could not be undone. */
  const [withoutUndo, setWithoutUndo] = useState(false);
  /** Extra confirmation, only when duplicates would hide words (see hidesWords). */
  const [hidingAccepted, setHidingAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<UndoInfo>();
  const [undoAsked, setUndoAsked] = useState(false);
  /** Focus moves to the undo question when it opens, so screen readers read it (not an alert). */
  const undoHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (undoAsked) undoHeading.current?.focus();
  }, [undoAsked]);
  /** Bumped to read the undo state again (after a merge or an undo). */
  const [undoVersion, setUndoVersion] = useState(0);
  const [message, setMessage] = useState<string>();
  const [needsTap, setNeedsTap] = useState(false);

  useEffect(() => {
    let active = true;
    backup.undoInfo().then(
      (info) => {
        if (active) setUndo(info);
      },
      () => {
        if (active) setUndo(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [backup, undoVersion]);

  /** Runs an action; an unexpected failure shows `failure`, which says what did not happen. */
  async function run(
    action: () => Promise<void>,
    failure: Failure = {
      title: DATA_UNCHANGED,
      text: 'Something went wrong. Your data was not changed. Try again.',
    },
  ) {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await action();
    } catch {
      setError(failure.text, failure.title);
    } finally {
      setBusy(false);
    }
  }

  const handleFile = (file: File) =>
    run(async () => {
      const text = await readBackupFile(file);
      if (!text.ok) {
        setError(describeBackupError(text.error));
        return;
      }
      const preview = await backup.previewMerge(text.value);
      if (!preview.ok) {
        setError(describeBackupError(preview.error));
        return;
      }
      setChecked(false);
      setWithoutUndo(false);
      setHidingAccepted(false);
      setState({ step: 'confirm', fileName: file.name, text: text.value, preview: preview.value });
    });

  const handleMerge = (
    fileName: string,
    text: string,
    options: { withoutUndo: boolean; acceptedHiddenWords: readonly string[] },
  ) =>
    run(async () => {
      const result = await backup.merge(text, options);
      if (!result.ok) {
        setError(describeBackupError(result.error));
        // The data changed since the preview, so the merge now needs a confirmation the screen did
        // not ask for: show the up-to-date preview with its checkboxes, never a dead end.
        const kind = result.error.kind;
        if (kind === 'unconfirmed-hiding' || kind === 'undo-unavailable') {
          const preview = await backup.previewMerge(text);
          if (preview.ok) {
            setWithoutUndo(false);
            setHidingAccepted(false);
            setState({ step: 'confirm', fileName, text, preview: preview.value });
          }
        }
        return;
      }
      setUndoAsked(false);
      setState({ step: 'done', summary: result.value });
      setUndoVersion((n) => n + 1);
    });

  const handleUndo = () =>
    run(async () => {
      const result = await backup.undoMerge();
      setUndoAsked(false);
      setUndoVersion((n) => n + 1);
      if (!result.ok) {
        setError(describeBackupError(result.error));
        return;
      }
      setState({ step: 'choose' });
      setMessage('Merge undone: the data is back as it was before the merge.');
    });

  const handleDiscard = () =>
    run(
      async () => {
        await backup.discardUndo();
        setUndoAsked(false);
        setUndoVersion((n) => n + 1);
        setMessage('Undo copy discarded: the merge can no longer be undone.');
      },
      {
        title: '✕ The undo copy was not discarded',
        text: 'The merge can still be undone. Try again.',
      },
    );

  const handleSaveCopy = (retry: boolean) =>
    run(
      async () => {
        const file = await backup.preMergeFile(timeZone);
        if (!file) {
          setMessage('There is no pre-merge copy any more.');
          return;
        }
        const outcome = await share(
          new File([file.json], file.name, { type: 'application/json' }),
          {
            retry,
          },
        );
        setNeedsTap(outcome === 'needs-tap');
        setMessage(
          {
            'needs-tap': 'Copy ready. Tap "Save pre-merge copy" again to choose where to keep it.',
            shared: 'Pre-merge copy saved.',
            downloaded: 'Pre-merge copy downloaded.',
            cancelled: 'Cancelled. The pre-merge copy was not saved.',
          }[outcome],
        );
      },
      {
        title: '✕ The pre-merge copy was not saved',
        text: 'The pre-merge copy was not saved. Try again.',
      },
    );

  const warnings = state.step === 'confirm' ? warningsOf(state.preview) : [];

  return (
    <section aria-labelledby={`${id}-title`} className="flex w-full flex-col gap-5">
      <ScreenHeader title="Merge backup" titleId={`${id}-title`} onBack={onClose} />

      {state.step === 'choose' && (
        <div className="flex flex-col gap-2">
          <p>
            Merge combines a backup with the data on this device: nothing is replaced, the most
            recent changes win and every review is kept.
          </p>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            To sync two devices, merge in both directions: export a backup on each one and merge it
            on the other.
          </p>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            To avoid duplicates, import your CSV on one device only and move the data with Merge or
            Restore.
          </p>
          <label htmlFor={`${id}-file`} className="mt-2 font-semibold">
            Backup file (.json)
          </label>
          <input
            id={`${id}-file`}
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              // Clear it so picking the same file again fires onChange again.
              e.currentTarget.value = '';
              if (file) void handleFile(file);
            }}
            className="block w-full text-base file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-neutral-200 file:px-4 file:font-medium dark:file:bg-neutral-700 dark:file:text-neutral-100"
          />
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            Nothing changes until you confirm.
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
            <p className="mt-2 font-semibold">Changes on this device</p>
            <ChangeList changes={state.preview.changes} />
          </div>
          {warnings.length > 0 && (
            <section
              aria-labelledby={`${id}-warnings`}
              className="rounded-lg border-2 border-amber-600 p-3 text-amber-900 dark:text-amber-200"
            >
              <h2 id={`${id}-warnings`} className="font-semibold">
                Check before merging
              </h2>
              <ul className="mt-1 list-disc pl-5">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </section>
          )}
          {state.preview.undoAvailable && (
            <p className="text-sm">
              A copy of the current data is kept on this device, so the merge can be undone.
            </p>
          )}
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setChecked(e.currentTarget.checked);
              }}
              className="size-6 shrink-0"
            />
            <span>I have checked the changes. Merge this backup into the data on this device.</span>
          </label>
          {hidesWords(state.preview) && (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={hidingAccepted}
                onChange={(e) => {
                  setHidingAccepted(e.currentTarget.checked);
                }}
                className="size-6 shrink-0"
              />
              <span>Merge anyway: I understand these words will become inactive.</span>
            </label>
          )}
          {!state.preview.undoAvailable && (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={withoutUndo}
                onChange={(e) => {
                  setWithoutUndo(e.currentTarget.checked);
                }}
                className="size-6 shrink-0"
              />
              <span>Merge anyway, without the option to undo.</span>
            </label>
          )}
          <button
            type="button"
            disabled={
              !checked ||
              (!state.preview.undoAvailable && !withoutUndo) ||
              (hidesWords(state.preview) && !hidingAccepted) ||
              busy
            }
            onClick={() =>
              void handleMerge(state.fileName, state.text, {
                withoutUndo: !state.preview.undoAvailable,
                // What the user confirmed with the extra checkbox (nothing if it was not shown).
                acceptedHiddenWords: hidingAccepted ? hiddenWordIds(state.preview) : [],
              })
            }
            className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Merging…' : 'Merge'}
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
            {state.summary.applied ? (
              <>
                <p className="font-semibold">✓ Backup merged</p>
                <ChangeList changes={state.summary.changes} />
              </>
            ) : (
              <p className="font-semibold">
                Nothing to merge: this device already has everything in this file.
              </p>
            )}
            {state.summary.generatedCards > 0 && (
              <p className="mt-1 text-sm">
                {plural(state.summary.generatedCards, 'card')} created for new words.
              </p>
            )}
          </div>
          <p className="text-sm">
            To finish syncing, export a backup here and merge it on the other device.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white"
          >
            Done
          </button>
        </div>
      )}

      {undo && state.step !== 'confirm' && (
        <div className="flex flex-col gap-3 rounded-lg border border-neutral-400 p-3">
          <p>Last merge: {new Date(undo.takenAt).toLocaleString(undefined, { timeZone })}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveCopy(needsTap)}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Save pre-merge copy
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDiscard()}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Discard undo copy
          </button>
          {undoAsked ? (
            <div role="group" aria-labelledby={`${id}-undo`} className="flex flex-col gap-3">
              <h2 id={`${id}-undo`} ref={undoHeading} tabIndex={-1} className="font-semibold">
                Undo the merge?
              </h2>
              <p>
                Undoing brings back the data as it was before the merge.{' '}
                {describeChangesSince(undo.changesSince)}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUndo()}
                className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
              >
                {busy ? 'Undoing…' : 'Undo merge'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setUndoAsked(false);
                }}
                className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-4 font-medium"
              >
                Keep the merged data
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setUndoAsked(true);
                setUndoVersion((n) => n + 1); // count the reviews again right now
              }}
              className="min-h-11 touch-manipulation rounded-lg border border-red-700 px-4 font-medium text-red-700 dark:text-red-400"
            >
              Undo merge…
            </button>
          )}
        </div>
      )}

      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {message}
      </p>

      {error && (
        <div
          role="alert"
          className="rounded-lg border-2 border-red-700 p-3 text-red-900 dark:text-red-200"
        >
          <p className="font-semibold">{error.title}</p>
          <p className="mt-1">{error.text}</p>
        </div>
      )}
    </section>
  );
}
