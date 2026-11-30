import { CardState, Grade, logGroupKey, type CardLookup, type ReviewLog } from './card.ts';

export interface SessionSummary {
  /** Ratings given in the session (a card rated twice counts twice). */
  readonly reviews: number;
  /** Distinct cards seen. */
  readonly cards: number;
  /** Cards seen for the first time (pre-review state New). */
  readonly newCards: number;
  readonly byGrade: Readonly<Record<Grade, number>>;
  readonly totalMs: number;
}

/**
 * Summary of a session, computed from its ReviewLogs (the session state is the log). Cards are
 * counted per word and kind when the lookup knows them (merged duplicates count once).
 */
export function summarizeSession(
  logs: readonly ReviewLog[],
  lookup: CardLookup = new Map(),
): SessionSummary {
  const byGrade: Record<Grade, number> = {
    [Grade.Again]: 0,
    [Grade.Hard]: 0,
    [Grade.Good]: 0,
    [Grade.Easy]: 0,
  };
  const cards = new Set<string>();
  const fresh = new Set<string>();
  let totalMs = 0;
  for (const log of logs) {
    byGrade[log.rating]++;
    const key = logGroupKey(log, lookup);
    cards.add(key);
    if (log.fsrs.state === CardState.New) fresh.add(key);
    totalMs += log.durationMs;
  }
  return { reviews: logs.length, cards: cards.size, newCards: fresh.size, byGrade, totalMs };
}
