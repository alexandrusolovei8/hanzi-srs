// Pure logic of the exam-style exercises: picking a round from the bank and checking answers.
// Randomness is injected (like the clock elsewhere) so tests are deterministic.
import { samePinyin } from '../pinyin.ts';
import { shuffle, type Random } from '../practice.ts';
import {
  BLANK,
  type DialogueItem,
  type ExerciseBank,
  type ExerciseKind,
  type FillBlankSet,
  type ReorderItem,
  type VocabWord,
} from './types.ts';

/** Lesson filter value that keeps every lesson. */
export const ALL_LESSONS = 'all';

/** Pairs on one 连线 board: enough to need thought, few enough to fit an iPhone screen. */
export const MATCH_BOARD_SIZE = 6;

/** Items per round, per kind. A fill-in set already holds about six sentences. */
export const ROUND_SIZE: Readonly<Record<ExerciseKind, number>> = {
  match: 3,
  fill: 2,
  reorder: 6,
  dialogue: 6,
};

const inLesson = (lesson: string) => (item: { readonly lesson: string }) =>
  lesson === ALL_LESSONS || item.lesson === lesson;

/**
 * Words available for 连线 in a lesson. A word repeated in several lessons counts once, so a board
 * never shows the same hanzi twice.
 */
export function vocabFor(bank: ExerciseBank, lesson: string): VocabWord[] {
  const seen = new Set<string>();
  return bank.vocab.filter(inLesson(lesson)).filter((word) => {
    if (seen.has(word.hanzi)) return false;
    seen.add(word.hanzi);
    return true;
  });
}

/**
 * Splits shuffled words into 连线 boards. A board never holds two words with the same pinyin
 * (tones included), which would make the matching ambiguous; a clashing word moves to a later
 * board. A board needs at least 2 pairs.
 */
export function matchBoards(
  words: readonly VocabWord[],
  random: Random,
  boards: number,
  size: number = MATCH_BOARD_SIZE,
): VocabWord[][] {
  const out: VocabWord[][] = [];
  let rest = shuffle(words, random);
  while (out.length < boards && rest.length > 0) {
    const board: VocabWord[] = [];
    const later: VocabWord[] = [];
    for (const word of rest) {
      const clash = board.some((w) => samePinyin(w.pinyin, word.pinyin));
      if (board.length < size && !clash) board.push(word);
      else later.push(word);
    }
    if (board.length < 2) break;
    out.push(board);
    rest = later;
  }
  return out;
}

/** How many items of each kind a lesson offers (match: words; fill: sets; others: items). */
export function countsFor(bank: ExerciseBank, lesson: string): Record<ExerciseKind, number> {
  const keep = inLesson(lesson);
  return {
    match: vocabFor(bank, lesson).length,
    fill: bank.fill.filter(keep).length,
    reorder: bank.reorder.filter(keep).length,
    dialogue: bank.dialogue.filter(keep).length,
  };
}

/** A shuffled selection of up to `size` items of the lesson. */
export function pickItems<T extends { readonly lesson: string }>(
  items: readonly T[],
  lesson: string,
  random: Random,
  size: number,
): T[] {
  return shuffle(items.filter(inLesson(lesson)), random).slice(0, Math.max(1, Math.floor(size)));
}

// --- 选词填空 ---------------------------------------------------------------------------------

/** The sentence around its gap. */
export function splitBlank(text: string): { readonly before: string; readonly after: string } {
  const at = text.indexOf(BLANK);
  if (at < 0) return { before: text, after: '' };
  return { before: text.slice(0, at), after: text.slice(at + BLANK.length) };
}

/** The word bank of a set: its answers, shuffled. */
export function fillBank(set: FillBlankSet, random: Random): string[] {
  return shuffle(
    set.sentences.map((s) => s.answer),
    random,
  );
}

/** Per sentence, whether the word placed in its gap is the expected one. */
export function checkFill(set: FillBlankSet, placed: readonly (string | undefined)[]): boolean[] {
  return set.sentences.map((sentence, i) => placed[i] === sentence.answer);
}

// --- 连词成句 ---------------------------------------------------------------------------------

/** The words of an item in random order, never in the order of the model answer (if avoidable). */
export function scrambleWords(item: ReorderItem, random: Random): string[] {
  const correct = [item.words, ...(item.alternatives ?? [])].map((w) => w.join(''));
  let out = shuffle(item.words, random);
  // A few attempts are enough: with 3+ distinct words most orders are wrong.
  for (let i = 0; i < 5 && correct.includes(out.join('')); i++) out = shuffle(item.words, random);
  return out;
}

/** The model sentence, with its final punctuation. */
export const reorderSentence = (item: ReorderItem): string => item.words.join('') + item.end;

/**
 * True if the chosen order spells the model answer or one of its alternatives. Compared as text,
 * so two identical tiles swapped (or tiles that join into the same string) still count.
 */
export function checkReorder(item: ReorderItem, chosen: readonly string[]): boolean {
  const text = chosen.join('');
  return [item.words, ...(item.alternatives ?? [])].some((words) => words.join('') === text);
}

// --- 用所给的词完成对话 ------------------------------------------------------------------------

/** Punctuation and spaces that do not change an answer (full and half width). */
const IGNORED = /[\s\p{P}]/gu;

/** An answer reduced to what matters for comparison: no spaces, no punctuation. */
export function normalizeAnswer(text: string): string {
  return text.normalize('NFKC').replace(IGNORED, '');
}

/**
 * - `correct`: matches an accepted answer.
 * - `missing-given`: does not use the given word (the exam requires it): try again.
 * - `compare`: uses the given word but is not in the list; the learner compares it with the model
 *   answer and decides, since a short list cannot hold every correct sentence.
 * - `empty`: nothing typed.
 */
export type DialogueVerdict = 'correct' | 'missing-given' | 'compare' | 'empty';

/** The parts of the given word, e.g. `跟……一起` → [`跟`, `一起`]. */
export function givenParts(given: string): string[] {
  return given
    .split(/…+|\.{3,}/u)
    .map(normalizeAnswer)
    .filter((part) => part !== '');
}

/** True if every part of the given word appears in the answer, in order. */
export function usesGiven(given: string, answer: string): boolean {
  const text = normalizeAnswer(answer);
  let from = 0;
  for (const part of givenParts(given)) {
    const at = text.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

export function checkDialogue(item: DialogueItem, answer: string): DialogueVerdict {
  const text = normalizeAnswer(answer);
  if (text === '') return 'empty';
  if (item.answers.some((accepted) => normalizeAnswer(accepted) === text)) return 'correct';
  if (!usesGiven(item.given, text)) return 'missing-given';
  return 'compare';
}

/** The dialogue line with the gap filled by the model answer (for feedback). */
export function modelLine(item: DialogueItem): string {
  const line = item.lines.find((l) => l.text.includes(BLANK));
  return line ? line.text.replace(BLANK, item.answers[0] ?? '') : '';
}
