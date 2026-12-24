import { useEffect, useMemo, useState } from 'react';
import type { Deck } from '../../domain/deck.ts';
import type { CommitSummary, Repositories } from '../../db/repositories/index.ts';
import type { FileFailure } from '../../importers/batch.ts';
import { DEMO_DECK_NAME } from '../../domain/demoDeck.ts';
import { pinyinProTool, type PinyinTool } from '../../importers/enrich/pinyinTool.ts';
import { describeBatchError } from '../../importers/messages.ts';
import {
  buildPreview,
  candidatesToCommit,
  mergePreviews,
  withPinyin,
  type PreviewContext,
} from '../../importers/preview.ts';
import { readImportFiles } from '../../importers/readFile.ts';
import type { RawEntry } from '../../importers/types.ts';
import { DemoDeckButton } from '../demo/DemoDeckButton.tsx';
import { ChooseFileStep, type ChooseFileResult } from './ChooseFileStep.tsx';
import { planDeckGroups, type DeckGroup } from './destinations.ts';
import { PreviewStep } from './PreviewStep.tsx';

/** One deck of the import: its files' rows, classified against that deck only. */
interface PreviewGroup extends DeckGroup {
  readonly entries: readonly RawEntry[];
  readonly context: PreviewContext;
}

interface PreviewState {
  readonly step: 'preview';
  readonly fileNames: readonly string[];
  /** Picked files left out because of file-level errors; the others are imported. */
  readonly failures: readonly FileFailure[];
  readonly groups: readonly PreviewGroup[];
}

interface DeckResult {
  readonly deckLabel: string;
  readonly summary: CommitSummary;
}

type State =
  | { readonly step: 'choose' }
  | PreviewState
  | {
      readonly step: 'done';
      readonly fileCount: number;
      readonly results: readonly DeckResult[];
    };

export interface ImportScreenProps {
  readonly repos: Pick<Repositories, 'decks' | 'imports'>;
  readonly onClose: () => void;
  /** Injectable for tests; pinyin-pro by default. */
  readonly pinyin?: PinyinTool;
}

const DECKS_FAILED = 'Your decks could not be read from this device.';
const READ_FAILED = 'The files could not be read. Try again.';
const COMMIT_FAILED =
  'Nothing was imported: the words could not be saved on this device. Try again.';

function total(results: readonly DeckResult[], key: Exclude<keyof CommitSummary, 'deckId'>) {
  return results.reduce((sum, r) => sum + r.summary[key], 0);
}

/**
 * Two steps: choose files + destination → preview + confirm. Several files go into one deck or
 * one deck per file; either way they are written in one transaction (all or nothing).
 * Loaded lazily (pulls in pinyin-pro).
 */
export default function ImportScreen({
  repos,
  onClose,
  pinyin = pinyinProTool,
}: ImportScreenProps) {
  const [state, setState] = useState<State>({ step: 'choose' });
  const [decks, setDecks] = useState<readonly Deck[] | undefined>();
  const [fileErrors, setFileErrors] = useState<readonly string[]>([]);
  const [commitError, setCommitError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [decksFailed, setDecksFailed] = useState(false);
  /** Bumped by "Try again" to read the decks again. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    repos.decks.list().then(
      (list) => {
        if (!active) return;
        setDecks(list);
        setDecksFailed(false);
      },
      () => {
        if (active) setDecksFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [repos, state.step, attempt]);

  const preview = useMemo(
    () =>
      state.step === 'preview'
        ? mergePreviews(state.groups.map((g) => buildPreview(g.entries, g.context)))
        : undefined,
    [state],
  );

  async function handleChoose({ files, destination }: ChooseFileResult) {
    setBusy(true);
    setFileErrors([]);
    try {
      const batch = await readImportFiles(files);
      if (!batch.ok) {
        setFileErrors(describeBatchError(batch.error));
        return;
      }
      const planned = planDeckGroups(destination, batch.value.fileNames, decks ?? []);
      const groups: PreviewGroup[] = [];
      for (const group of planned) {
        const saved =
          group.target.kind === 'existing'
            ? await repos.imports.previewContext(group.target.deckId)
            : { existing: [], deletedHanzi: new Set<string>() };
        groups.push({
          ...group,
          entries: batch.value.entries.filter(
            (e) => e.file !== undefined && group.fileNames.includes(e.file),
          ),
          context: { ...saved, pinyin },
        });
      }
      setState({
        step: 'preview',
        fileNames: batch.value.fileNames,
        failures: batch.value.failures,
        groups,
      });
    } catch {
      setFileErrors([READ_FAILED]);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(current: PreviewState, updateChanged: boolean) {
    // Decks with nothing to write are left out, so no empty deck is created.
    const toWrite = current.groups
      .map((group) => ({
        group,
        candidates: candidatesToCommit(buildPreview(group.entries, group.context), {
          updateChanged,
        }),
      }))
      .filter((g) => g.candidates.length > 0);
    setBusy(true);
    setCommitError(undefined);
    try {
      const result = await repos.imports.commitMany(
        toWrite.map(({ group, candidates }) => ({ target: group.target, candidates })),
        { updateChanged },
      );
      if (result.ok) {
        setState({
          step: 'done',
          fileCount: current.fileNames.length,
          results: result.value.map((summary, i) => ({
            deckLabel: toWrite[i]?.group.deckLabel ?? '',
            summary,
          })),
        });
      } else {
        setCommitError(
          `Nothing was imported (${result.error.kind}). Check the rows and try again.`,
        );
      }
    } catch {
      setCommitError(COMMIT_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="import-title" className="flex w-full flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 id="import-title" className="text-2xl font-bold">
          Import words
        </h1>
        <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 underline">
          Close
        </button>
      </div>
      <p className="text-sm text-neutral-600 dark:text-neutral-300">
        Step {state.step === 'choose' ? 1 : 2} of 2
      </p>

      {decksFailed && state.step === 'choose' && (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-lg border-2 border-pen p-3"
        >
          <p>{DECKS_FAILED}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-grid-strong px-4 font-semibold"
          >
            Try again
          </button>
        </div>
      )}

      {state.step === 'choose' && (
        <ChooseFileStep
          decks={decks}
          errors={fileErrors}
          busy={busy}
          onSubmit={(choice) => void handleChoose(choice)}
        />
      )}

      {state.step === 'choose' && (
        <section
          aria-labelledby="demo-title"
          className="flex flex-col gap-2 border-t border-grid pt-4"
        >
          <h2 id="demo-title" className="font-semibold">
            No file yet?
          </h2>
          <DemoDeckButton
            repos={repos}
            onLoaded={(summary) => {
              setState({
                step: 'done',
                fileCount: 1,
                results: [{ deckLabel: DEMO_DECK_NAME, summary }],
              });
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-grid-strong px-4 font-semibold disabled:opacity-50"
          />
        </section>
      )}

      {state.step === 'preview' && preview && (
        <PreviewStep
          preview={preview}
          fileNames={state.fileNames}
          failures={state.failures}
          destinations={state.groups}
          busy={busy}
          error={commitError}
          onUseSuggestion={(key, suggested) => {
            setState({
              ...state,
              groups: state.groups.map((g) => ({
                ...g,
                entries: withPinyin(g.entries, key, suggested),
              })),
            });
          }}
          onBack={() => {
            setCommitError(undefined);
            setState({ step: 'choose' });
          }}
          onConfirm={(updateChanged) => void handleConfirm(state, updateChanged)}
        />
      )}

      {state.step === 'done' && (
        <div className="flex flex-col gap-4">
          <div role="status" className="rounded-lg border-2 border-green-700 p-3">
            <p className="font-semibold">
              ✓ Imported {state.fileCount > 1 ? `${String(state.fileCount)} files ` : ''}into{' '}
              {state.results.length === 1
                ? state.results[0]?.deckLabel
                : `${String(state.results.length)} decks`}
            </p>
            <ul className="mt-1 list-disc pl-5">
              <li>Added: {total(state.results, 'added')}</li>
              <li>Restored: {total(state.results, 'restored')}</li>
              <li>Updated: {total(state.results, 'updated')}</li>
              <li>Skipped (already saved): {total(state.results, 'skipped')}</li>
            </ul>
            {state.results.length > 1 && (
              <ul aria-label="Words added per deck" className="mt-2 list-disc pl-5 text-sm">
                {state.results.map((r) => (
                  <li key={r.summary.deckId}>
                    {r.deckLabel}: {r.summary.added + r.summary.restored} added, {r.summary.updated}{' '}
                    updated
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setState({ step: 'choose' });
            }}
            className="min-h-11 rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Import more files
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white"
          >
            Done
          </button>
        </div>
      )}
    </section>
  );
}
