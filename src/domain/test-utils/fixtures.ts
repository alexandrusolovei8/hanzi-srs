import { createCard, Grade, type Card, type CardKind, type ReviewLog } from '../card.ts';
import { newEntityBase, type EntityDeps } from '../entity.ts';

/** A brand-new card (FSRS "New" state, due now), with optional overrides. */
export function makeCard(
  deps: EntityDeps,
  wordId: string,
  kind: CardKind = 'recognition',
  overrides: Partial<Card> = {},
): Card {
  return { ...createCard(deps, wordId, kind), ...overrides };
}

export function makeReviewLog(
  deps: EntityDeps,
  card: Card,
  overrides: Partial<ReviewLog> = {},
): ReviewLog {
  const base = newEntityBase(deps);
  return {
    ...base,
    cardId: card.id,
    rating: Grade.Good,
    reviewedAt: base.createdAt,
    durationMs: 4200,
    fsrs: {
      dueAt: card.dueAt,
      stability: card.stability,
      stabilityFast: card.stabilityFast,
      difficulty: card.difficulty,
      scheduledDays: card.scheduledDays,
      learningStep: card.learningStep,
      state: card.state,
    },
    ...overrides,
  };
}
