// A rating inside its undo window (SPEC §5 "Review session"): computed at the tap, not saved yet.
// While it is pending, everything that reads the queue or today's logs sees it as if it were saved.
import type { Card, ReviewLog } from './card.ts';
import type { RatedCard } from './scheduler.ts';

export interface PendingRating extends RatedCard {
  /** `updatedAt` of the card when it was rated: the save is refused if the stored card differs. */
  readonly expectedUpdatedAt: number;
}

export interface PendingView {
  readonly cards: readonly Card[];
  readonly logs: readonly ReviewLog[];
}

/**
 * Cards and logs as if the pending rating were saved: the card is replaced by its rated version
 * (added if absent) and the pending log is appended (once). Without a pending rating, the input
 * as is. Callers that only want one study day's logs filter the result by `reviewedAt`.
 */
export function withPending(
  cards: readonly Card[],
  logs: readonly ReviewLog[],
  pending: PendingRating | undefined,
): PendingView {
  if (pending === undefined) return { cards, logs };
  const rated = pending.card;
  const replaced = cards.some((c) => c.id === rated.id)
    ? cards.map((c) => (c.id === rated.id ? rated : c))
    : [...cards, rated];
  const alreadyLogged = logs.some((l) => l.id === pending.log.id);
  return { cards: replaced, logs: alreadyLogged ? logs : [...logs, pending.log] };
}
