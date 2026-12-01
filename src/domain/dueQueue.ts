// The due queue from already-loaded data: the pure part of the review repository's queue read,
// shared with anything that builds the queue outside IndexedDB (e.g. from a backup file).
import type { Card, CardLookup, ReviewLog } from './card.ts';
import type { StudyDay } from './day.ts';
import { queueCandidates } from './production.ts';
import {
  buildQueue,
  countNewIntroduced,
  countReviewsDone,
  type QueueSettings,
  type ReviewQueue,
} from './queue.ts';
import type { Word } from './word.ts';

export interface DueQueueInput {
  /** Active words the queue is limited to (all decks, or the topic's deck). */
  readonly words: readonly Word[];
  /** Active cards of every deck; cards whose word is not in `words` are left out. */
  readonly cards: readonly Card[];
  /** ReviewLogs of the study day, across all decks (the daily limits are global). */
  readonly todayLogs: readonly ReviewLog[];
  /** The cards today's logs belong to, inactive ones included (see cardGroupKey). */
  readonly lookup: CardLookup;
  readonly now: number;
  readonly day: StudyDay;
  readonly settings: QueueSettings;
}

export interface DueQueue {
  readonly queue: ReviewQueue;
  /** The words of `input.words` by id, to pair queued cards with their word. */
  readonly wordById: ReadonlyMap<string, Word>;
}

/**
 * Production eligibility, "write it after you have seen it", one card per word per day, then the
 * due dates and the daily new-card and review limits (counted from today's logs).
 */
export function assembleDueQueue(input: DueQueueInput): DueQueue {
  const { words, cards, todayLogs, lookup, now, day, settings } = input;
  // Deleting a word soft-deletes its cards, so this only guards against inconsistent data
  // (e.g. a hand-edited backup): a card is never shown without its word.
  const wordById = new Map(words.map((w) => [w.id, w]));
  const candidates = queueCandidates({
    cards: cards.filter((c) => wordById.has(c.wordId)),
    wordById,
    logs: todayLogs,
    day,
    lookup,
  });
  const queue = buildQueue({
    cards: candidates,
    now,
    day,
    newIntroducedToday: countNewIntroduced(todayLogs, day, lookup),
    reviewsDoneToday: countReviewsDone(todayLogs, day, lookup),
    settings,
  });
  return { queue, wordById };
}
