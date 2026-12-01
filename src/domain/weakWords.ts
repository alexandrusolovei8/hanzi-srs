// Weak words (SPEC §5 "Statistics"): the words the user keeps forgetting. Pure, computed from the
// append-only ReviewLog and the cards' lapse counts.
import { cardGroupKey, Grade, type Card, type CardLookup, type ReviewLog } from './card.ts';
import type { Word } from './word.ts';

export interface WeakWord {
  readonly word: Word;
  /** "Again" ratings since `since`, over every card of the word (merged duplicates included). */
  readonly again: number;
  /** Ratings since `since`, of any grade. */
  readonly ratings: number;
  /** Times the word's cards fell from Review to Relearning, ever (one count per word and kind). */
  readonly lapses: number;
}

export interface WeakWordsInput {
  /** Active words to rank (all decks, or one deck). */
  readonly words: readonly Word[];
  /** Cards of those words, inactive duplicates included (their lapses are not added twice). */
  readonly cards: readonly Card[];
  /** ReviewLogs; those before `since` are ignored. */
  readonly logs: readonly ReviewLog[];
  /** The cards the logs belong to, inactive ones included. */
  readonly lookup: CardLookup;
  /** Start of the window for `again` and `ratings` (epoch ms). */
  readonly since: number;
}

const byHanziThenId = (a: Word, b: Word) =>
  a.hanzi < b.hanzi ? -1 : a.hanzi > b.hanzi ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/**
 * Words with at least one "Again" in the window or one lapse, weakest first: most "Again" ratings,
 * then most lapses, then most ratings, then hanzi (a total order, so the output is stable).
 * Logs are tied to words through the lookup, so a merged duplicate's logs count for its word;
 * lapses are taken per word and kind (`cardGroupKey`), the highest of duplicate cards.
 */
export function weakWords(input: WeakWordsInput): WeakWord[] {
  const { words, cards, logs, lookup, since } = input;
  const wordById = new Map(words.map((w) => [w.id, w]));

  const lapsesByGroup = new Map<string, { wordId: string; lapses: number }>();
  for (const card of cards) {
    if (!wordById.has(card.wordId)) continue;
    const key = cardGroupKey(card);
    const seen = lapsesByGroup.get(key);
    if (!seen || card.lapses > seen.lapses) {
      lapsesByGroup.set(key, { wordId: card.wordId, lapses: card.lapses });
    }
  }

  const stats = new Map<string, { again: number; ratings: number; lapses: number }>();
  const statsOf = (wordId: string) => {
    let s = stats.get(wordId);
    if (!s) {
      s = { again: 0, ratings: 0, lapses: 0 };
      stats.set(wordId, s);
    }
    return s;
  };
  for (const { wordId, lapses } of lapsesByGroup.values()) statsOf(wordId).lapses += lapses;
  for (const log of logs) {
    if (log.reviewedAt < since) continue;
    const ref = lookup.get(log.cardId);
    if (!ref || !wordById.has(ref.wordId)) continue;
    const s = statsOf(ref.wordId);
    s.ratings++;
    if (log.rating === Grade.Again) s.again++;
  }

  const result: WeakWord[] = [];
  for (const [wordId, s] of stats) {
    const word = wordById.get(wordId);
    if (word && (s.again > 0 || s.lapses > 0)) result.push({ word, ...s });
  }
  return result.sort(
    (a, b) =>
      b.again - a.again ||
      b.lapses - a.lapses ||
      b.ratings - a.ratings ||
      byHanziThenId(a.word, b.word),
  );
}
