import { CSV_COLUMNS, TAG_SEPARATOR } from './csv/csvImporter.ts';
import type { PreviewRow, RowError, RowStatus, RowWarning } from './preview.ts';
import type { BatchError, FileFailure } from './batch.ts';
import type { ImportError } from './types.ts';

const COLUMN_LIST = CSV_COLUMNS.join(', ');
const SAVE_AS_UTF8 = 'In Excel use File › Save As › "CSV UTF-8 (Comma delimited)".';

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** User-facing explanation of a file-level import error, saying exactly what to fix. */
export function describeImportError(error: ImportError): string {
  switch (error.kind) {
    case 'not-utf8':
      return `The file is not UTF-8 text, so Chinese characters would be garbled. Nothing was imported. ${SAVE_AS_UTF8}`;
    case 'file-too-large':
      return `The file is ${formatMegabytes(error.bytes)}; the limit is ${formatMegabytes(error.maxBytes)}. Split it into smaller files.`;
    case 'empty':
      return `The file is empty. The first row must be the header (${COLUMN_LIST}), followed by one word per row.`;
    case 'no-rows':
      return 'The file has a header but no words. Add one word per row below the header.';
    case 'too-many-rows':
      return `The file has ${String(error.rows)} rows; the limit is ${String(error.maxRows)}. Split it into smaller files.`;
    case 'unclosed-quote':
      return `A quote (") opened on line ${String(error.line)} is never closed. Close it, or remove it if it is not wrapping a cell.`;
    case 'missing-header':
      return `The first row looks like a word ("${error.firstRow}"), not a header. Insert a header row first, e.g. "${COLUMN_LIST}".`;
    case 'missing-hanzi-column': {
      const found =
        error.found.length > 0 ? `Found: ${error.found.join(', ')}.` : 'No column names found.';
      return `The header has no "hanzi" column, which is required. ${found} Valid columns: ${COLUMN_LIST}.`;
    }
    case 'unknown-column':
      return `Column ${String(error.position)} is named "${error.column}", which is not a valid column. Rename it to one of: ${COLUMN_LIST}, or delete it.`;
    case 'empty-column-name':
      return `Column ${String(error.position)} has no name in the header. Name it (${COLUMN_LIST}) or delete the column.`;
    case 'duplicate-column':
      return `The column "${error.column}" appears more than once in the header. Keep only one.`;
  }
}

/** Short format reminder shown next to the file picker. */
export const FORMAT_HINT = `UTF-8 CSV with a header row: ${COLUMN_LIST} (only hanzi is required). Separate several tags with "${TAG_SEPARATOR}".`;

/** Text labels for row statuses: status is never conveyed by color alone. */
export const STATUS_LABEL: Readonly<Record<RowStatus, string>> = {
  new: 'New',
  restore: 'Restore',
  duplicate: 'Duplicate',
  changed: 'Changed',
  error: 'Error',
};

export function describeRowError(error: RowError): string {
  switch (error.kind) {
    case 'missing-hanzi':
      return 'The hanzi cell is empty.';
    case 'no-han':
      return `"${error.hanzi}" contains no Chinese characters.`;
    case 'extra-cells':
      return `${String(error.count)} extra cell(s) beyond the header. Check separators and quotes.`;
  }
}

export function describeRowWarning(warning: RowWarning): string {
  switch (warning.kind) {
    case 'pinyin-mismatch':
      return `Pinyin differs from the suggestion "${warning.suggested}". Kept as written.`;
    case 'pinyin-no-tones':
      return `Pinyin has no tone marks. Suggestion: "${warning.suggested}".`;
    case 'non-han':
      return `Contains non-Chinese characters: ${warning.chars.join(' ')}`;
  }
}

/** Explains why a row is skipped or what it will do (empty for plain new rows). */
export function describeRowStatus(row: PreviewRow): string {
  switch (row.status) {
    case 'restore':
      return 'Restores a word you deleted from this deck.';
    case 'duplicate':
      if (row.duplicateOfLine === undefined) {
        return 'Already in this deck with the same data; skipped.';
      }
      return row.duplicateOfFile !== undefined && row.duplicateOfFile !== row.entry.file
        ? `Same hanzi as ${row.duplicateOfFile}, line ${String(row.duplicateOfLine)}; skipped.`
        : `Same hanzi as line ${String(row.duplicateOfLine)}; skipped.`;
    case 'changed':
      return `Already in this deck; differs in ${(row.changedFields ?? []).join(', ')}.`;
    case 'new':
    case 'error':
      return '';
  }
}

/** User-facing explanation of why a group of picked files cannot be imported together. */
export function describeBatchError(error: BatchError): string[] {
  switch (error.kind) {
    case 'no-files':
      return ['Pick at least one file.'];
    case 'too-many-files':
      return [
        `You picked ${String(error.files)} files; the limit is ${String(error.maxFiles)} at a time. Import them in smaller groups.`,
      ];
    case 'too-many-total-rows':
      return [
        `Together the files have ${String(error.rows)} rows; the limit is ${String(error.maxRows)} per import. Import them in smaller groups.`,
      ];
    case 'all-files-failed':
      return error.failures.flatMap(describeFileFailure);
  }
}

/** One message per file-level error, prefixed with the file name. */
export function describeFileFailure(failure: FileFailure): string[] {
  return failure.errors.map((e) => `${failure.fileName}: ${describeImportError(e)}`);
}
