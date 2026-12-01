// Home statistics (SPEC §5 "Statistics"), computed from the study day's ReviewLogs.
// M4b SKELETON: reviewedToday is a stub; see the TODO(M4b) marker.
import type { CardLookup, ReviewLog } from './card.ts';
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
  _day: StudyDay,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
  _lookup: CardLookup = new Map(),
): ReviewedToday {
  // TODO(M4b): filter by day, group by word and kind. Stub: counts every log, groups by card id.
  return { cards: new Set(logs.map((l) => l.cardId)).size, ratings: logs.length };
}
