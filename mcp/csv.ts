// CSV files for the outbox, in the app's import format (docs/import-format.md). Pure.
//
// CSV injection: a spreadsheet treats a cell starting with "=", "+", "-" or "@" (or a tab or
// carriage return before one) as a formula. The user may open the file in Excel before importing,
// so such cells are refused, not escaped: prefixing "'" would change the word's data after
// import. Hanzi and pinyin cannot start that way (their schemas require a Han character or a
// letter first); meaning and tags are checked here. Control and invisible characters are refused
// anywhere, so a cell can never break a row or hide text.
import { err, ok, type Result } from '../src/domain/result.ts';
import { CSV_COLUMNS, TAG_SEPARATOR } from '../src/importers/csv/csvImporter.ts';

const FORMULA_START = /^[=+\-@\t\r]/;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export type CellProblem = 'formula' | 'invisible';

/** Why a cell value may not be written, if any. Checked raw and trimmed (the importer trims). */
export function cellProblem(value: string): CellProblem | undefined {
  if (FORMULA_START.test(value) || FORMULA_START.test(value.trim())) return 'formula';
  if (INVISIBLE.test(value)) return 'invisible';
  return undefined;
}

export interface CsvWord {
  readonly hanzi: string;
  readonly pinyin?: string | undefined;
  readonly meaning?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

/** UTF-8 byte order mark, so Excel opens the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

const quote = (cell: string) => `"${cell.replaceAll('"', '""')}"`;

/**
 * The import file: UTF-8 BOM (Excel), header `hanzi,pinyin,meaning,tags`, every cell quoted,
 * CRLF line ends. Re-checks every cell, so a caller that skipped validation cannot write a
 * formula.
 */
export function buildCsv(words: readonly CsvWord[]): Result<string, string> {
  const lines = [CSV_COLUMNS.join(',')];
  for (const [i, w] of words.entries()) {
    const cells = [w.hanzi, w.pinyin ?? '', w.meaning ?? '', (w.tags ?? []).join(TAG_SEPARATOR)];
    const bad = cells.findIndex((c) => c !== '' && cellProblem(c) !== undefined);
    if (bad !== -1) return err(`words[${String(i)}].${String(CSV_COLUMNS[bad])} cannot be written`);
    lines.push(cells.map(quote).join(','));
  }
  return ok(`${BOM}${lines.join('\r\n')}\r\n`);
}
