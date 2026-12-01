// Which card to show next. Pure: given the active cards, the time and the study day, it returns the
// ordered queue. The review screen recomputes it from the database after every rating, so closing
// the app mid-session loses nothing (the session state IS the database).
import { CardState, logGroupKey, type Card, type CardLookup, type ReviewLog } from './card.ts';
import type { StudyDay } from './day.ts';

export interface QueueSettings {
  /** New cards introduced per study day (fixed in M4a; configurable in M4b). */
  readonly newPerDay: number;
  /** One new card after every N reviews, so new cards don't all come first or last. */
  readonly reviewsPerNew: number;
  /**
   * When nothing else is left, learning cards due within this window are shown early
   * (Anki's "learn ahead limit"; same 20-minute default).
   */
  readonly learnAheadMs: number;
  /**
   * Review-state cards per study day, across all decks (SPEC §5 "Settings").
   * TODO(M4b): not applied yet by buildQueue.
   */
  readonly maxReviewsPerDay: number;
}

export const DEFAULT_QUEUE_SETTINGS: QueueSettings = {
  newPerDay: 20,
  reviewsPerNew: 4,
  learnAheadMs: 20 * 60_000,
  maxReviewsPerDay: 200,
};

export interface QueueInput {
  /** Active (non-deleted) cards of active words. */
  readonly cards: readonly Card[];
  readonly now: number;
  readonly day: StudyDay;
  /** New cards already introduced in this study day (see countNewIntroduced). */
  readonly newIntroducedToday: number;
  /** Review-state cards already rated in this study day (see countReviewsDone). Defaults to 0. */
  readonly reviewsDoneToday?: number;
  readonly settings: QueueSettings;
}

export interface ReviewQueue {
  /** Cards to show now, in order. The first one is next. */
  readonly cards: readonly Card[];
  readonly counts: { readonly learning: number; readonly review: number; readonly new: number };
  /**
   * Set only when `cards` is empty but a learning card is still due later in this study day:
   * the time to come back ("come back in N min").
   */
  readonly waitUntil?: number;
  /**
   * Set (to the limit) when Review-state cards due today are held back by maxReviewsPerDay:
   * "Daily review limit reached (N). Change it in Settings". TODO(M4b): never set yet.
   */
  readonly reviewLimitReached?: number;
}

const isLearning = (c: Card) => c.state === CardState.Learning || c.state === CardState.Relearning;
const byDue = (a: Card, b: Card) => a.dueAt - b.dueAt || a.createdAt - b.createdAt;
const byCreated = (a: Card, b: Card) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);

/**
 * "Due today":
 * - review cards: due before the next day cutoff (a card due at 18:00 can be done in the morning);
 * - learning/relearning cards: by exact time (due at or before now; minute-level steps matter);
 * - new cards: up to the daily limit, oldest first.
 */
export function buildQueue(input: QueueInput): ReviewQueue {
  const { cards, now, day, settings } = input;

  const learningNow = cards.filter((c) => isLearning(c) && c.dueAt <= now).sort(byDue);
  const reviews = cards
    .filter((c) => c.state === CardState.Review && c.dueAt < day.end)
    .sort(byDue);
  const newLeft = Math.max(0, settings.newPerDay - input.newIntroducedToday);
  const fresh = cards
    .filter((c) => c.state === CardState.New)
    .sort(byCreated)
    .slice(0, newLeft);

  const queue = [...learningNow, ...interleave(reviews, fresh, settings.reviewsPerNew)];

  const laterLearning = cards
    .filter((c) => isLearning(c) && c.dueAt > now && c.dueAt < day.end)
    .sort(byDue);
  if (queue.length === 0) {
    const ahead = laterLearning.filter((c) => c.dueAt <= now + settings.learnAheadMs);
    queue.push(...ahead);
  }

  const counts = {
    learning: queue.filter(isLearning).length,
    review: queue.filter((c) => c.state === CardState.Review).length,
    new: queue.filter((c) => c.state === CardState.New).length,
  };
  const first = laterLearning[0];
  return queue.length === 0 && first
    ? { cards: queue, counts, waitUntil: first.dueAt }
    : { cards: queue, counts };
}

function interleave(reviews: readonly Card[], fresh: readonly Card[], setting: number): Card[] {
  // At least one review per round, or the loop never ends once the new cards run out (0, a
  // negative value or NaN would push no review). Settings become user-editable in M4b.
  const every = Number.isFinite(setting) && setting >= 1 ? Math.floor(setting) : 1;
  const out: Card[] = [];
  let r = 0;
  let n = 0;
  while (r < reviews.length || n < fresh.length) {
    for (let i = 0; i < every && r < reviews.length; i++) out.push(reviews[r++] as Card);
    if (n < fresh.length) out.push(fresh[n++] as Card);
  }
  return out;
}

/**
 * New cards introduced in a study day, counted from the append-only ReviewLog (not from card
 * state, which changes): a log whose pre-review snapshot is New, one per card — per word and kind
 * when the lookup knows the card, so two merged duplicates introduced on two devices count once.
 */
export function countNewIntroduced(
  logs: readonly ReviewLog[],
  day: StudyDay,
  lookup: CardLookup = new Map(),
): number {
  const keys = new Set<string>();
  for (const log of logs) {
    if (
      log.fsrs.state === CardState.New &&
      log.reviewedAt >= day.start &&
      log.reviewedAt < day.end
    ) {
      keys.add(logGroupKey(log, lookup));
    }
  }
  return keys.size;
}

/**
 * Review-state cards rated in a study day, counted from the ReviewLog: a log whose pre-review
 * snapshot is Review, one per word and kind when the lookup knows the card.
 */
/* eslint-disable @typescript-eslint/no-unused-vars -- TODO(M4b): stub */
export function countReviewsDone(
  _logs: readonly ReviewLog[],
  _day: StudyDay,
  _lookup: CardLookup = new Map(),
): number {
  // TODO(M4b): count them. Stub: 0, so the limit never applies (the M4a behavior).
  return 0;
}
/* eslint-enable @typescript-eslint/no-unused-vars */
