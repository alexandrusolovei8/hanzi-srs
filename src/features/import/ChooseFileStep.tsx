import { useId, useState, type SyntheticEvent } from 'react';
import type { Deck } from '../../domain/deck.ts';
import type { DeckTarget } from '../../db/repositories/index.ts';
import { uniqueFileNames } from '../../importers/batch.ts';
import { FORMAT_HINT } from '../../importers/messages.ts';
import { deckNameForFile, planDeckGroups, type Destination } from './destinations.ts';

/** `<select>` value for "create a new deck". Deck ids are UUIDs, so it cannot collide. */
const NEW_DECK = '__new__';

// iOS Files app: list both extensions and MIME types so .csv/.tsv/.txt files are not greyed out.
const ACCEPT =
  '.csv,.tsv,.txt,text/csv,text/comma-separated-values,text/tab-separated-values,text/plain';

const TEMPLATES = [
  { file: 'hanzi-srs-template.csv', label: 'Template (comma)' },
  { file: 'hanzi-srs-template-semicolon.csv', label: 'Template (semicolon, Excel ES/EU)' },
];

export interface ChooseFileResult {
  /** One or more files, imported together. */
  readonly files: readonly File[];
  readonly destination: Destination;
}

interface Props {
  /** Undefined while loading. */
  readonly decks: readonly Deck[] | undefined;
  readonly errors: readonly string[];
  readonly busy: boolean;
  readonly onSubmit: (choice: ChooseFileResult) => void;
}

export function ChooseFileStep({ decks, errors, busy, onSubmit }: Props) {
  const id = useId();
  const [files, setFiles] = useState<readonly File[]>([]);
  const [choice, setChoice] = useState<string | undefined>();
  const [newName, setNewName] = useState('');
  const [perFileChoice, setPerFileChoice] = useState(false);
  // "One deck per file" only means something with several files.
  const perFile = perFileChoice && files.length > 1;

  // Until the user picks, default to the first deck, or to a new deck if there are none.
  const deckChoice = choice ?? decks?.[0]?.id ?? NEW_DECK;
  const isNew = deckChoice === NEW_DECK;
  const deckName = isNew ? newName.trim() : decks?.find((d) => d.id === deckChoice)?.name;
  const canSubmit = files.length > 0 && decks !== undefined && (perFile || !!deckName) && !busy;
  const perFilePlan = perFile
    ? planDeckGroups(
        { kind: 'deck-per-file' },
        uniqueFileNames(files.map((f) => f.name)),
        decks ?? [],
      )
    : [];

  function handleSubmit(event: SyntheticEvent) {
    event.preventDefault();
    if (files.length === 0) return;
    if (perFile) {
      onSubmit({ files, destination: { kind: 'deck-per-file' } });
      return;
    }
    if (!deckName) return;
    const target: DeckTarget = isNew
      ? { kind: 'new', name: deckName }
      : { kind: 'existing', deckId: deckChoice };
    onSubmit({ files, destination: { kind: 'one-deck', target, deckLabel: deckName } });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5" aria-busy={busy}>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-file`} className="font-semibold">
          1. CSV files
        </label>
        <input
          id={`${id}-file`}
          type="file"
          accept={ACCEPT}
          multiple
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            const picked = [...(e.currentTarget.files ?? [])];
            setFiles(picked);
            const first = picked[0];
            if (first && newName === '') setNewName(deckNameForFile(first.name));
          }}
          className="block w-full text-base file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-neutral-200 file:px-4 file:font-medium dark:file:bg-neutral-700 dark:file:text-neutral-100"
        />
        {files.length > 1 && (
          <div aria-live="polite">
            <p className="text-sm font-medium">{files.length} files selected:</p>
            <ul className="list-disc pl-5 text-sm break-all">
              {files.map((f, i) => (
                <li key={`${String(i)}-${f.name}`}>{f.name}</li>
              ))}
            </ul>
          </div>
        )}
        <p id={`${id}-hint`} className="text-sm text-neutral-600 dark:text-neutral-300">
          {FORMAT_HINT} You can pick several files at once.
        </p>
        <ul className="flex flex-wrap gap-x-4 text-sm">
          {TEMPLATES.map((t) => (
            <li key={t.file}>
              <a
                href={`${import.meta.env.BASE_URL}templates/${t.file}`}
                download
                className="inline-flex min-h-11 items-center underline"
              >
                {t.label}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col gap-2">
        {files.length > 1 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">Put the words in</legend>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name={`${id}-destination`}
                checked={!perFile}
                onChange={() => {
                  setPerFileChoice(false);
                }}
                className="size-6"
              />
              <span>One deck for all files</span>
            </label>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name={`${id}-destination`}
                checked={perFile}
                onChange={() => {
                  setPerFileChoice(true);
                }}
                className="size-6"
              />
              <span>One deck per file (named after the file)</span>
            </label>
          </fieldset>
        )}
        {perFile ? (
          <div aria-live="polite">
            <p className="font-semibold">2. Decks</p>
            <ul aria-label="Deck for each file" className="list-disc pl-5 text-sm break-all">
              {perFilePlan.map((group) => (
                <li key={group.deckLabel}>
                  {group.fileNames.join(', ')} →{' '}
                  <span className="font-medium">{group.deckLabel}</span> (
                  {group.target.kind === 'new' ? 'new deck' : 'existing deck'})
                </li>
              ))}
            </ul>
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
              A deck with the same name as the file is reused, so importing a file again adds no
              duplicates.
            </p>
          </div>
        ) : (
          <>
            <label htmlFor={`${id}-deck`} className="font-semibold">
              2. Deck
            </label>
            <select
              id={`${id}-deck`}
              value={deckChoice}
              disabled={decks === undefined}
              onChange={(e) => {
                setChoice(e.currentTarget.value);
              }}
              className="min-h-11 rounded-lg border border-neutral-400 bg-transparent px-3 text-base"
            >
              {decks?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              <option value={NEW_DECK}>New deck…</option>
            </select>
            {isNew && (
              <>
                <label htmlFor={`${id}-name`} className="text-sm">
                  New deck name
                </label>
                <input
                  id={`${id}-name`}
                  type="text"
                  value={newName}
                  maxLength={100}
                  onChange={(e) => {
                    setNewName(e.currentTarget.value);
                  }}
                  className="min-h-11 rounded-lg border border-neutral-400 bg-transparent px-3 text-base"
                />
              </>
            )}
          </>
        )}
      </div>

      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border-2 border-red-700 p-3 text-red-900 dark:text-red-200"
        >
          <p className="font-semibold">✕ Nothing was imported</p>
          <ul className="mt-1 list-disc pl-5">
            {errors.map((message, i) => (
              <li key={`${String(i)}-${message}`}>{message}</li>
            ))}
          </ul>
        </div>
      )}

      <button
        type="submit"
        disabled={!canSubmit}
        className="min-h-11 rounded-lg bg-red-700 px-4 font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Reading…' : 'Preview'}
      </button>
    </form>
  );
}
