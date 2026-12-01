// propose_words: turns words suggested by the model into an import file in outbox/. Nothing is
// written to the app: the user reviews the file in the app's import preview and confirms there.
// The rows go through the same preview as the CSV importer (pinyin check, duplicates against the
// deck in the latest backup), and only rows the import would add or change are written.
import type { Backup } from '../../src/db/backup/format.ts';
import { isDeleted } from '../../src/domain/entity.ts';
import { err, ok, type Result } from '../../src/domain/result.ts';
import { normalizeText } from '../../src/domain/validation.ts';
import type { PinyinTool } from '../../src/importers/enrich/pinyinTool.ts';
import { buildPreview, type RowWarning } from '../../src/importers/preview.ts';
import type { RawEntry } from '../../src/importers/types.ts';
import { buildCsv, cellProblem, type CsvWord } from '../csv.ts';
import { describeNameError, validateName } from '../names.ts';
import { cleanText, TEXT_LIMITS } from '../text.ts';

export interface ProposeInput {
  readonly deckName: string;
  readonly deckId?: string | undefined;
  readonly words: readonly CsvWord[];
}

export interface ProposeDeps {
  /** The latest backup, or undefined when there is none yet (duplicates are then not checked). */
  readonly backup: Backup | undefined;
  readonly pinyin: PinyinTool;
  /** Writes `<stem>.csv` (or a free variant) to the outbox; returns the file name. */
  readonly write: (stem: string, content: string) => Promise<Result<string, string>>;
}

/** Most problems listed in one error message. */
const MAX_PROBLEMS = 10;

function cellProblems(words: readonly CsvWord[]): string[] {
  const problems: string[] = [];
  words.forEach((w, i) => {
    const cells: [string, string | undefined][] = [
      ['meaning', w.meaning],
      ...(w.tags ?? []).map((t, j): [string, string] => [`tags[${String(j)}]`, t]),
    ];
    for (const [field, value] of cells) {
      const problem = value === undefined ? undefined : cellProblem(value);
      if (problem === 'formula') {
        problems.push(
          `words[${String(i)}].${field} starts with =, +, -, @, tab or carriage return ` +
            '(a spreadsheet would run it as a formula): rephrase it.',
        );
      } else if (problem === 'invisible') {
        problems.push(`words[${String(i)}].${field} contains control or invisible characters.`);
      }
    }
  });
  return problems;
}

function targetDeck(backup: Backup | undefined, input: ProposeInput, name: string) {
  const decks = backup?.decks.filter((d) => !isDeleted(d)) ?? [];
  if (input.deckId !== undefined) {
    const deck = decks.find((d) => d.id === input.deckId);
    return deck ? ok(deck) : err(`No deck with id ${input.deckId} in the backup: call list_decks.`);
  }
  return ok(decks.find((d) => normalizeText(d.name) === name));
}

const warningText = (w: RowWarning) =>
  w.kind === 'non-han'
    ? { kind: w.kind, chars: w.chars.map((c) => cleanText(c, 4)) }
    : { kind: w.kind, suggested: cleanText(w.suggested, TEXT_LIMITS.pinyin) };

export async function proposeWords(
  input: ProposeInput,
  deps: ProposeDeps,
): Promise<Result<object, string>> {
  const name = validateName(input.deckName);
  if (!name.ok) return err(`deckName: ${describeNameError(name.error)}`);

  const problems = cellProblems(input.words);
  if (problems.length > 0) return err(problems.slice(0, MAX_PROBLEMS).join('\n'));

  const deck = targetDeck(deps.backup, input, name.value);
  if (!deck.ok) return deck;
  const deckWords = deck.value
    ? (deps.backup?.words ?? []).filter((w) => w.deckId === deck.value?.id)
    : [];

  // Line numbers as in the file: the header is line 1.
  const entries: RawEntry[] = input.words.map((w, i) => ({
    line: i + 2,
    hanzi: w.hanzi,
    ...(w.pinyin === undefined ? {} : { pinyin: w.pinyin }),
    ...(w.meaning === undefined || w.meaning.trim() === '' ? {} : { meaning: w.meaning }),
    ...(w.tags === undefined || w.tags.length === 0 ? {} : { tags: w.tags }),
  }));
  const preview = buildPreview(entries, {
    existing: deckWords.filter((w) => !isDeleted(w)),
    deletedHanzi: new Set(deckWords.filter(isDeleted).map((w) => normalizeText(w.hanzi))),
    pinyin: deps.pinyin,
  });

  const toWrite = preview.rows.filter(
    (r) => r.status === 'new' || r.status === 'restore' || r.status === 'changed',
  );
  let file: string | undefined;
  if (toWrite.length > 0) {
    const csv = buildCsv(toWrite.map((r) => input.words[r.entry.line - 2] as CsvWord));
    if (!csv.ok) return csv;
    const written = await deps.write(name.value, csv.value);
    if (!written.ok) return written;
    file = written.value;
  }

  return ok({
    ...(file === undefined
      ? { file: null, nextStep: 'Nothing to import: every word is already in the deck.' }
      : {
          file: `outbox/${file}`,
          nextStep:
            `In the app: Import › pick outbox/${file} › deck "${name.value}" ` +
            `(${deck.value ? 'existing deck' : 'new deck'}). Review the preview there before importing.`,
        }),
    deck: {
      name: name.value,
      existing: deck.value !== undefined,
      ...(deck.value ? { id: deck.value.id } : {}),
    },
    duplicatesChecked: deps.backup !== undefined,
    summary: preview.summary.byStatus,
    rows: preview.rows.map((r) => ({
      hanzi: cleanText(r.entry.hanzi, TEXT_LIMITS.hanzi),
      status: r.status,
      written: toWrite.includes(r),
      ...(r.pinyinGenerated ? { pinyinGenerated: true } : {}),
      ...(r.warnings.length > 0 ? { warnings: r.warnings.map(warningText) } : {}),
      ...(r.changedFields ? { changedFields: r.changedFields } : {}),
    })),
  });
}
