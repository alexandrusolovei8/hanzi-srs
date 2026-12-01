// Home statistics (SPEC §5 "Statistics"), computed from the study day's ReviewLogs.
import { logGroupKey, type CardLookup, type ReviewLog } from './card.ts';
import type { StudyDay } from './day.ts';

export interface ReviewedToday {
  /** Distinct cards rated, per word and kind (`cardGroupKey`): merged duplicates count once. */
  readonly cards: number;
  /** Ratings given (a card rated twice counts twice). */
  readonly ratings: number;
}

/**
 * What was reviewed in `day`, across all decks. `logs` may include logs outside the day (ignored);
 * the lookup must include inactive cards. The caller adds the pending rating's log, if any.
 */
export function reviewedToday(
  logs: readonly ReviewLog[],
  day: StudyDay,
  lookup: CardLookup = new Map(),
): ReviewedToday {
  const inDay = logs.filter((l) => l.reviewedAt >= day.start && l.reviewedAt < day.end);
  return {
    cards: new Set(inDay.map((l) => logGroupKey(l, lookup))).size,
    ratings: inDay.length,
  };
}
