// A rating inside its undo window (SPEC §5 "Review session"): computed at the tap, not saved yet.
// While it is pending, everything that reads the queue or today's logs sees it as if it were saved.
// M4b SKELETON: withPending is a stub; see the TODO(M4b) marker.
import type { Card, ReviewLog } from './card.ts';
import type { RatedCard } from './scheduler.ts';

export interface PendingRating extends RatedCard {
  /** `updatedAt` of the card when it was shown: the save is refused if the stored card differs. */
  readonly expectedUpdatedAt: number;
}

export interface PendingView {
  readonly cards: readonly Card[];
  readonly logs: readonly ReviewLog[];
}

/**
 * Cards and logs as if the pending rating were saved: the card is replaced by its rated version
 * (added if absent) and the pending log is appended. Without a pending rating, the input as is.
 */
export function withPending(
  cards: readonly Card[],
  logs: readonly ReviewLog[],
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
  _pending: PendingRating | undefined,
): PendingView {
  // TODO(M4b): apply the pending rating. Stub: ignores it (the M4a behavior, everything saved).
  return { cards, logs };
}
