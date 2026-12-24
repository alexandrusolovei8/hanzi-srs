import { useId, useState } from 'react';
import type { FileFailure } from '../../importers/batch.ts';
import type { DeckGroup } from './destinations.ts';
import {
  describeFileFailure,
  describeRowError,
  describeRowStatus,
  describeRowWarning,
  STATUS_LABEL,
} from '../../importers/messages.ts';
import {
  candidatesToCommit,
  entryKey,
  pinyinSuggestion,
  type Preview,
  type PreviewRow,
  type RowStatus,
} from '../../importers/preview.ts';

/** Symbol + text + color: status is never conveyed by color alone. */
const STATUS_STYLE: Readonly<Record<RowStatus, { symbol: string; className: string }>> = {
  new: { symbol: '+', className: 'bg-jade-soft text-ink' },
  restore: { symbol: '↺', className: 'bg-indigo-soft text-ink' },
  duplicate: { symbol: '=', className: 'border border-grid-strong text-ink-soft' },
  changed: { symbol: '≠', className: 'bg-ochre-soft text-ink' },
  error: { symbol: '✕', className: 'bg-pen-soft text-ink' },
}; // prettier-ignore

const SUMMARY_ORDER: readonly RowStatus[] = ['new', 'restore', 'changed', 'duplicate', 'error'];

function StatusBadge({ status }: { status: RowStatus }) {
  const style = STATUS_STYLE[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-sm font-medium ${style.className}`}
    >
      <span aria-hidden="true">{style.symbol}</span>
      {STATUS_LABEL[status]}
    </span>
  );
}

function WarningBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-ochre-soft px-2 py-0.5 text-sm font-medium text-ink">
      <span aria-hidden="true">⚠</span>
      Warning
    </span>
  );
}

interface RowProps {
  readonly row: PreviewRow;
  /** Show the File column (several files imported together). */
  readonly showFile: boolean;
  readonly onUseSuggestion: (key: string, pinyin: string) => void;
}

function Row({ row, showFile, onUseSuggestion }: RowProps) {
  const { entry } = row;
  const suggestion = pinyinSuggestion(row);
  const statusNote = describeRowStatus(row);
  const notes = [
    ...row.errors.map(describeRowError),
    ...row.warnings.map(describeRowWarning),
    ...(statusNote === '' ? [] : [statusNote]),
  ];
  const pinyin = row.candidate?.pinyin ?? entry.pinyin ?? '';
  const meaning = row.candidate?.meaning ?? entry.meaning ?? '';

  return (
    <tr className="border-t border-grid align-top">
      {showFile && <td className="px-2 py-2 text-sm break-all">{entry.file}</td>}
      <td className="px-2 py-2 text-sm text-ink-soft tabular-nums">{entry.line}</td>
      <td className="px-2 py-2">
        <div className="flex flex-col items-start gap-1">
          <StatusBadge status={row.status} />
          {row.status !== 'error' && row.warnings.length > 0 && <WarningBadge />}
        </div>
      </td>
      <td lang="zh-CN" className="px-2 py-2 text-lg">
        {entry.hanzi || <span className="text-sm text-ink-soft">(empty)</span>}
      </td>
      <td className="px-2 py-2">
        {pinyin}
        {row.pinyinGenerated && <span className="block text-xs text-ink-soft">generated</span>}
      </td>
      <td className="px-2 py-2 whitespace-pre-line">
        {meaning || <span className="text-sm text-ink-soft">(empty)</span>}
      </td>
      <td className="px-2 py-2 text-sm">
        {notes.length > 0 && (
          <ul className="flex flex-col gap-1">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {suggestion !== undefined && (
          <button
            type="button"
            onClick={() => {
              onUseSuggestion(entryKey(entry), suggestion);
            }}
            aria-label={`Use suggestion ${suggestion} for ${entry.hanzi}`}
            className="mt-2 min-h-11 rounded-lg border border-grid-strong px-3 font-medium"
          >
            Use suggestion
          </button>
        )}
      </td>
    </tr>
  );
}

interface Props {
  readonly preview: Preview;
  /** Files whose rows are in the preview. */
  readonly fileNames: readonly string[];
  /** Picked files left out because of file-level errors. */
  readonly failures: readonly FileFailure[];
  /** Where the rows go: one entry per deck. */
  readonly destinations: readonly Pick<DeckGroup, 'deckLabel' | 'fileNames' | 'target'>[];
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onUseSuggestion: (key: string, pinyin: string) => void;
  readonly onBack: () => void;
  readonly onConfirm: (updateChanged: boolean) => void;
}

export function PreviewStep({
  preview,
  fileNames,
  failures,
  destinations,
  busy,
  error,
  onUseSuggestion,
  onBack,
  onConfirm,
}: Props) {
  const id = useId();
  const [updateChanged, setUpdateChanged] = useState(false);
  const { summary } = preview;
  const toWrite = candidatesToCommit(preview, { updateChanged }).length;
  const showFile = fileNames.length > 1;

  return (
    <div className="flex flex-col gap-4" aria-busy={busy}>
      {destinations.length === 1 ? (
        <p className="break-all">
          <span className="font-semibold">
            {showFile ? `${String(fileNames.length)} files` : fileNames[0]}
          </span>{' '}
          → deck <span className="font-semibold">{destinations[0]?.deckLabel}</span>
        </p>
      ) : (
        <p className="font-semibold">
          {fileNames.length} files → {destinations.length} decks
        </p>
      )}
      {showFile && (
        <ul aria-label="Files in this import" className="list-disc pl-5 text-sm break-all">
          {destinations.flatMap((d) =>
            d.fileNames.map((name) => (
              <li key={name}>
                {name}
                {destinations.length > 1 && (
                  <>
                    {' '}
                    → <span className="font-medium">{d.deckLabel}</span> (
                    {d.target.kind === 'new' ? 'new deck' : 'existing deck'})
                  </>
                )}
              </li>
            )),
          )}
        </ul>
      )}

      {failures.length > 0 && (
        <section
          aria-labelledby={`${id}-failures`}
          className="rounded-lg border-2 border-pen p-3 text-pen"
        >
          <h2 id={`${id}-failures`} className="font-semibold">
            ✕ Not imported: {failures.length} file{failures.length === 1 ? '' : 's'}
          </h2>
          <ul className="mt-1 list-disc pl-5 break-words">
            {failures.flatMap(describeFileFailure).map((message, i) => (
              <li key={`${String(i)}-${message}`}>{message}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            Fix {failures.length === 1 ? 'it' : 'them'} and import again; the other files are not
            affected.
          </p>
        </section>
      )}

      <section aria-labelledby={`${id}-summary`} className="rounded-lg border border-grid p-3">
        <h2 id={`${id}-summary`} className="mb-2 font-semibold">
          Summary: {summary.total} rows
        </h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
          {SUMMARY_ORDER.map((status) => (
            <div key={status} className="flex justify-between gap-2">
              <dt>
                <StatusBadge status={status} />
              </dt>
              <dd className="tabular-nums">{summary.byStatus[status]}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-2">
            <dt>
              <WarningBadge />
            </dt>
            <dd className="tabular-nums">{summary.withWarnings}</dd>
          </div>
        </dl>
        <p className="mt-2 text-sm text-ink-soft">
          Warnings never block a row and never change your data. Errors and duplicates are skipped.
        </p>
      </section>

      {summary.byStatus.changed > 0 && (
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={updateChanged}
            onChange={(e) => {
              setUpdateChanged(e.currentTarget.checked);
            }}
            className="size-6"
          />
          <span>
            Update the changed words ({summary.byStatus.changed}) with the file&apos;s data
          </span>
        </label>
      )}

      <div
        className="max-h-[60dvh] overflow-auto rounded-lg border border-grid"
        tabIndex={0}
        role="region"
        aria-label={`Rows in the ${showFile ? 'files' : 'file'} (scrollable)`}
      >
        <table className="w-full min-w-[40rem] border-collapse text-left">
          <caption className="sr-only">
            Preview of every row in the {showFile ? 'files' : 'file'}
          </caption>
          <thead className="sticky top-0 bg-paper-raised text-sm">
            <tr>
              {showFile && (
                <th scope="col" className="px-2 py-2">
                  File
                </th>
              )}
              <th scope="col" className="px-2 py-2">
                Line
              </th>
              <th scope="col" className="px-2 py-2">
                Status
              </th>
              <th scope="col" className="px-2 py-2">
                Hanzi
              </th>
              <th scope="col" className="px-2 py-2">
                Pinyin
              </th>
              <th scope="col" className="px-2 py-2">
                Meaning
              </th>
              <th scope="col" className="px-2 py-2">
                Notes
              </th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => (
              <Row
                key={entryKey(row.entry)}
                row={row}
                showFile={showFile}
                onUseSuggestion={onUseSuggestion}
              />
            ))}
          </tbody>
        </table>
      </div>

      {error !== undefined && (
        <p role="alert" className="rounded-lg border-2 border-pen p-3 text-pen">
          ✕ {error}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={toWrite === 0 || busy}
          onClick={() => {
            onConfirm(updateChanged);
          }}
          className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Importing…' : `Import ${String(toWrite)} word${toWrite === 1 ? '' : 's'}`}
        </button>
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className="min-h-11 rounded-lg border border-grid-strong px-4 font-medium"
        >
          Back
        </button>
      </div>
    </div>
  );
}
