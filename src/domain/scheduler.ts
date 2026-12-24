// Scheduling port. The rest of the app depends on this interface, never on ts-fsrs directly:
// the only implementation lives in `fsrs/tsFsrsScheduler.ts`, so upgrading or replacing the
// library means touching that one file (plus its tests).
import { MAX_ANSWER_MS } from './answerTime.ts';
import { Grade, type Card, type FsrsCardState, type ReviewLog } from './card.ts';
import { newEntityBase, touch, type EntityDeps } from './entity.ts';
import { err, ok, type Result } from './result.ts';

/** What the scheduler reads and writes: FSRS state plus the review counters. Dates are epoch ms. */
export interface SchedulableCard extends FsrsCardState {
  /** Stable card id: seeds interval fuzzing so cards reviewed together still spread out. */
  readonly id: string;
  readonly reps: number;
  readonly lapses: number;
}

const GRADE_VALUES: readonly Grade[] = [Grade.Again, Grade.Hard, Grade.Good, Grade.Easy];

export interface SchedulerSettings {
  /** Target probability of recall when a card comes due. Strictly between 0 and 1. */
  readonly desiredRetention: number;
  /** Spread review intervals slightly so cards learned together don't stay bunched. */
  readonly enableFuzz: boolean;
}

/** FSRS default (also Anki's): more retention means many more reviews. */
export const DEFAULT_SCHEDULER_SETTINGS: SchedulerSettings = {
  desiredRetention: 0.9,
  enableFuzz: true,
};

export type SchedulerError =
  | { readonly kind: 'invalid-settings'; readonly message: string }
  /** The library could not be loaded or initialised (e.g. a lazy chunk failed to download). */
  | { readonly kind: 'unavailable'; readonly message: string }
  /** The library rejected a card (corrupted scheduling fields). */
  | { readonly kind: 'invalid-card'; readonly message: string };

export interface Scheduler {
  /** Next scheduling state after rating `card` with `grade` at `now`. Pure: never mutates `card`. */
  review(card: SchedulableCard, grade: Grade, now: number): Result<SchedulableCard, SchedulerError>;
}

/** Creating a scheduler is asynchronous (ts-fsrs v6 loads its model lazily) and may fail. */
export type SchedulerFactory = (
  settings: SchedulerSettings,
) => Promise<Result<Scheduler, SchedulerError>>;

export function validateSchedulerSettings(
  settings: SchedulerSettings,
): Result<SchedulerSettings, SchedulerError> {
  const r = settings.desiredRetention;
  if (!Number.isFinite(r) || r <= 0 || r >= 1) {
    return err({
      kind: 'invalid-settings',
      message: `desiredRetention must be between 0 and 1 (exclusive), got ${String(r)}`,
    });
  }
  return ok(settings);
}

/** How long until the card is due again, for each grade (ms); a grade it cannot schedule is absent. */
export type IntervalPreview = Readonly<Partial<Record<Grade, number>>>;

/** What each rating would do, without doing it (the scheduler is pure). */
export function previewIntervals(
  scheduler: Scheduler,
  card: SchedulableCard,
  now: number,
): IntervalPreview {
  const preview: Partial<Record<Grade, number>> = {};
  for (const grade of GRADE_VALUES) {
    const next = scheduler.review(card, grade, now);
    if (next.ok) preview[grade] = next.value.dueAt - now;
  }
  return preview;
}

export interface RatedCard {
  readonly card: Card;
  readonly log: ReviewLog;
}

/**
 * Applies one rating: the updated card plus its append-only ReviewLog, which stores the card's FSRS
 * state *before* the review (enables undo). Persisting both atomically is the caller's job.
 */
export function rateCard(
  scheduler: Scheduler,
  deps: EntityDeps,
  card: Card,
  grade: Grade,
  durationMs: number,
): Result<RatedCard, SchedulerError> {
  const now = deps.clock.now();
  const next = scheduler.review(card, grade, now);
  if (!next.ok) return next;

  // A reviewed card always has lastReviewAt, so the result replaces every FSRS field.
  const { id, ...changes } = next.value; // id is identity, never a change
  const updated = touch(card, deps.clock, changes);
  const log: ReviewLog = {
    ...newEntityBase(deps),
    cardId: card.id,
    rating: grade,
    reviewedAt: now,
    // SPEC §5 "Review session": capped, so a locked phone does not inflate the session "Time".
    durationMs: Math.min(MAX_ANSWER_MS, Math.max(0, Math.round(durationMs))),
    fsrs: snapshot(card),
  };
  return ok({ card: updated, log });
}

function snapshot(card: FsrsCardState): FsrsCardState {
  const base = {
    dueAt: card.dueAt,
    stability: card.stability,
    stabilityFast: card.stabilityFast,
    difficulty: card.difficulty,
    scheduledDays: card.scheduledDays,
    learningStep: card.learningStep,
    state: card.state,
  };
  return card.lastReviewAt === undefined ? base : { ...base, lastReviewAt: card.lastReviewAt };
}
