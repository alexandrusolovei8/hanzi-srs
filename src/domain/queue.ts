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
  /** Review-state cards per study day, across all decks (SPEC §5 "Settings"). */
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
   * "Daily review limit reached (N). Change it in Settings".
   */
  readonly reviewLimitReached?: number;
}

const isLearning = (c: Card) => c.state === CardState.Learning || c.state === CardState.Relearning;
const byId = (a: Card, b: Card) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** dueAt, then createdAt, then id: a total order, so the review limit cuts deterministically. */
const byDue = (a: Card, b: Card) => a.dueAt - b.dueAt || a.createdAt - b.createdAt || byId(a, b);
const byCreated = (a: Card, b: Card) => a.createdAt - b.createdAt || byId(a, b);

/**
 * "Due today":
 * - review cards: due before the next day cutoff (a card due at 18:00 can be done in the morning),
 *   up to the daily review limit, earliest due first;
 * - learning/relearning cards: by exact time (due at or before now; minute-level steps matter);
 * - new cards: up to the daily limit, oldest first.
 */
export function buildQueue(input: QueueInput): ReviewQueue {
  const { cards, now, day, settings } = input;

  const learningNow = cards.filter((c) => isLearning(c) && c.dueAt <= now).sort(byDue);
  const dueReviews = cards
    .filter((c) => c.state === CardState.Review && c.dueAt < day.end)
    .sort(byDue);
  const reviewsLeft = Math.max(0, settings.maxReviewsPerDay - (input.reviewsDoneToday ?? 0));
  const reviews = dueReviews.slice(0, reviewsLeft);
  const heldBack = dueReviews.length > reviews.length;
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
  return {
    cards: queue,
    counts,
    ...(queue.length === 0 && first ? { waitUntil: first.dueAt } : {}),
    ...(heldBack ? { reviewLimitReached: settings.maxReviewsPerDay } : {}),
  };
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

/** Cards (per word and kind) rated in `day` whose pre-review state was `state`. */
function countRatedFrom(
  state: CardState,
  logs: readonly ReviewLog[],
  day: StudyDay,
  lookup: CardLookup,
): number {
  const keys = new Set<string>();
  for (const log of logs) {
    if (log.fsrs.state === state && log.reviewedAt >= day.start && log.reviewedAt < day.end) {
      keys.add(logGroupKey(log, lookup));
    }
  }
  return keys.size;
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
  return countRatedFrom(CardState.New, logs, day, lookup);
}

/**
 * Review-state cards rated in a study day, counted from the ReviewLog: a log whose pre-review
 * snapshot is Review, one per word and kind when the lookup knows the card.
 */
export function countReviewsDone(
  logs: readonly ReviewLog[],
  day: StudyDay,
  lookup: CardLookup = new Map(),
): number {
  return countRatedFrom(CardState.Review, logs, day, lookup);
}
