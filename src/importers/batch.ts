import { err, ok, type Result } from '../domain/result.ts';
import { IMPORT_LIMITS, type ImportError, type RawEntry } from './types.ts';

/** What reading one picked file produced. */
export interface FileOutcome {
  readonly fileName: string;
  readonly result: Result<RawEntry[], ImportError[]>;
}

/** A picked file that is left out of the import, with its file-level errors. */
export interface FileFailure {
  readonly fileName: string;
  readonly errors: readonly ImportError[];
}

/** Several files combined into one list of entries for one preview and one commit. */
export interface Batch {
  /** Files whose rows are in `entries`, in the order picked (names made unique). */
  readonly fileNames: readonly string[];
  /** Every row of every accepted file; each entry carries its `file`. */
  readonly entries: readonly RawEntry[];
  /** Files left out: the others are still imported. */
  readonly failures: readonly FileFailure[];
}

export type BatchError =
  | { readonly kind: 'no-files' }
  | { readonly kind: 'too-many-files'; readonly files: number; readonly maxFiles: number }
  | { readonly kind: 'too-many-total-rows'; readonly rows: number; readonly maxRows: number }
  | { readonly kind: 'all-files-failed'; readonly failures: readonly FileFailure[] };

/**
 * Gives repeated names a suffix ("words.csv", "words.csv (2)") so file + line identifies a row
 * even when the same name is picked from two folders.
 */
export function uniqueFileNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name} (${String(n)})`;
    used.add(unique);
    return unique;
  });
}

/** Checked before any file is read: picking too many files is refused up front. */
export function checkFileCount(count: number): Result<void, BatchError> {
  if (count === 0) return err({ kind: 'no-files' });
  if (count > IMPORT_LIMITS.maxFiles) {
    return err({ kind: 'too-many-files', files: count, maxFiles: IMPORT_LIMITS.maxFiles });
  }
  return ok(undefined);
}

/**
 * Pure: merges the files that were read into one batch. A file with errors is reported and left
 * out; the rest go ahead. Fails only when no file is usable or the rows together exceed the limit
 * (the user then imports the files in smaller groups).
 */
export function combineFiles(outcomes: readonly FileOutcome[]): Result<Batch, BatchError> {
  const counted = checkFileCount(outcomes.length);
  if (!counted.ok) return counted;

  const names = uniqueFileNames(outcomes.map((o) => o.fileName));
  const fileNames: string[] = [];
  const entries: RawEntry[] = [];
  const failures: FileFailure[] = [];
  outcomes.forEach((outcome, i) => {
    const file = names[i] ?? outcome.fileName;
    if (!outcome.result.ok) {
      failures.push({ fileName: file, errors: outcome.result.error });
      return;
    }
    fileNames.push(file);
    for (const entry of outcome.result.value) entries.push({ ...entry, file });
  });

  if (fileNames.length === 0) return err({ kind: 'all-files-failed', failures });
  if (entries.length > IMPORT_LIMITS.maxTotalRows) {
    return err({
      kind: 'too-many-total-rows',
      rows: entries.length,
      maxRows: IMPORT_LIMITS.maxTotalRows,
    });
  }
  return ok({ fileNames, entries, failures });
}
