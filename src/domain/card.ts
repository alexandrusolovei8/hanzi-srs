// Card and review-log types aligned with ts-fsrs 6.0.0 (FSRS-7 DefaultScheduler; the public types are
// identical in 6.0.1). Differences on purpose: dates are epoch ms (not Date), `lastReviewAt` is
// optional (not null), and `scheduleStatus` is not stored (derived from `state`).
// `fsrs/tsFsrsScheduler.ts` converts between both shapes. See SPEC.md §5 "FSRS alignment".
import { newEntityBase, type EntityBase, type EntityDeps } from './entity.ts';

export type CardKind = 'recognition' | 'production';
export const CARD_KINDS: readonly CardKind[] = ['recognition', 'production'];

/** Same numeric values as ts-fsrs `State`. */
export const CardState = { New: 0, Learning: 1, Review: 2, Relearning: 3 } as const;
export type CardState = (typeof CardState)[keyof typeof CardState];

/** Same numeric values as ts-fsrs `Grade` (Rating without `Manual = 0`). */
export const Grade = { Again: 1, Hard: 2, Good: 3, Easy: 4 } as const;
export type Grade = (typeof Grade)[keyof typeof Grade];

/** FSRS memory/scheduling state of a card (FSRS-7 card fields). */
export interface FsrsCardState {
  readonly dueAt: number;
  readonly lastReviewAt?: number;
  readonly stability: number;
  /** FSRS-7 only: short-term stability component. */
  readonly stabilityFast: number;
  readonly difficulty: number;
  readonly scheduledDays: number;
  readonly learningStep: number;
  readonly state: CardState;
}

export interface Card extends EntityBase, FsrsCardState {
  readonly wordId: string;
  readonly kind: CardKind;
  readonly reps: number;
  readonly lapses: number;
}

/**
 * One review event. Append-only: never updated or deleted (updatedAt === createdAt).
 * `fsrs` is the card's FSRS state *before* the review, which is what ts-fsrs needs to undo it.
 */
export interface ReviewLog extends EntityBase {
  readonly cardId: string;
  readonly rating: Grade;
  readonly reviewedAt: number;
  readonly durationMs: number;
  readonly fsrs: FsrsCardState;
}

/** What a log consumer needs to know about the card a log belongs to. */
export type CardRef = Pick<Card, 'wordId' | 'kind'>;

/** cardId → card, including inactive cards (a merged duplicate keeps its logs). */
export type CardLookup = ReadonlyMap<string, CardRef>;

/**
 * Key of the cards that count as "the same card": one card per word and kind. Two cards can share
 * it after a merge (both devices generated the card); the inactive one keeps its ReviewLogs, so
 * anything that aggregates logs groups them by this key, not by `cardId` (SPEC §5 "Merge").
 */
export function cardGroupKey(card: CardRef): string {
  return `${card.wordId}\u0000${card.kind}`;
}

/** Group key of the card a log belongs to; a card missing from the lookup stands for itself. */
export function logGroupKey(log: Pick<ReviewLog, 'cardId'>, lookup: CardLookup): string {
  const card = lookup.get(log.cardId);
  return card ? cardGroupKey(card) : `card\u0000${log.cardId}`;
}

export function isCardState(value: unknown): value is CardState {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function isGrade(value: unknown): value is Grade {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

export function isCardKind(value: unknown): value is CardKind {
  return value === 'recognition' || value === 'production';
}

/** A brand-new card for a word: FSRS "New" state, due immediately (subject to the daily new limit). */
export function createCard(deps: EntityDeps, wordId: string, kind: CardKind): Card {
  const base = newEntityBase(deps);
  return {
    ...base,
    wordId,
    kind,
    dueAt: base.createdAt,
    stability: 0,
    stabilityFast: 0,
    difficulty: 0,
    scheduledDays: 0,
    learningStep: 0,
    reps: 0,
    lapses: 0,
    state: CardState.New,
  };
}
