import { CardState, Grade, type ReviewLog } from './card.ts';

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

/** Summary of a session, computed from its ReviewLogs (the session state is the log). */
export function summarizeSession(logs: readonly ReviewLog[]): SessionSummary {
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
    cards.add(log.cardId);
    if (log.fsrs.state === CardState.New) fresh.add(log.cardId);
    totalMs += log.durationMs;
  }
  return { reviews: logs.length, cards: cards.size, newCards: fresh.size, byGrade, totalMs };
}
