import { describe, expect, it } from 'vitest';
import { CardState, Grade } from './card.ts';
import { withPending, type PendingRating } from './pending.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';

function pendingFor(card: ReturnType<typeof makeCard>, deps = fakeDeps()): PendingRating {
  const rated = { ...card, state: CardState.Learning, reps: card.reps + 1, updatedAt: 99 };
  return {
    card: rated,
    log: makeReviewLog(deps, card, { rating: Grade.Again }),
    expectedUpdatedAt: card.updatedAt,
  };
}

describe('withPending (SPEC §5 "Review session": the queue sees a pending rating as saved)', () => {
  it('returns the input unchanged without a pending rating', () => {
    const deps = fakeDeps();
    const cards = [makeCard(deps, 'w1')];
    const logs = [makeReviewLog(deps, cards[0] ?? makeCard(deps, 'x'))];
    const view = withPending(cards, logs, undefined);
    expect(view.cards).toBe(cards);
    expect(view.logs).toBe(logs);
  });

  it('replaces the card by its rated version and appends the pending log', () => {
    const deps = fakeDeps();
    const a = makeCard(deps, 'w1');
    const b = makeCard(deps, 'w2');
    const pending = pendingFor(a, deps);
    const view = withPending([a, b], [], pending);
    expect(view.cards).toEqual([pending.card, b]);
    expect(view.logs).toEqual([pending.log]);
  });

  it('adds the rated card when it is not in the list, and never appends the log twice', () => {
    const deps = fakeDeps();
    const a = makeCard(deps, 'w1');
    const pending = pendingFor(a, deps);
    const view = withPending([], [pending.log], pending);
    expect(view.cards).toEqual([pending.card]);
    expect(view.logs).toEqual([pending.log]);
  });
});
