import { describe, expect, it } from 'vitest';
import { CardState, Grade } from './card.ts';
import { summarizeSession } from './session.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';

describe('summarizeSession', () => {
  it('counts ratings, distinct cards, new cards, grades and time', () => {
    const deps = fakeDeps();
    const a = makeCard(deps, 'w1');
    const b = makeCard(deps, 'w2', 'recognition', { state: CardState.Review });
    const logs = [
      makeReviewLog(deps, a, { rating: Grade.Again, durationMs: 1000 }),
      makeReviewLog(deps, a, { rating: Grade.Good, durationMs: 2000 }),
      makeReviewLog(deps, b, { rating: Grade.Easy, durationMs: 500 }),
    ];
    expect(summarizeSession(logs)).toEqual({
      reviews: 3,
      cards: 2,
      newCards: 1,
      byGrade: { [Grade.Again]: 1, [Grade.Hard]: 0, [Grade.Good]: 1, [Grade.Easy]: 1 },
      totalMs: 3500,
    });
  });

  it('counts two merged duplicates of the same word and kind as one card', () => {
    const deps = fakeDeps();
    const mine = makeCard(deps, 'w1', 'production');
    const theirs = makeCard(deps, 'w1', 'production');
    const logs = [makeReviewLog(deps, mine), makeReviewLog(deps, theirs)];
    const lookup = new Map([mine, theirs].map((c) => [c.id, c]));
    expect(summarizeSession(logs, lookup)).toMatchObject({ reviews: 2, cards: 1, newCards: 1 });
    expect(summarizeSession(logs)).toMatchObject({ cards: 2, newCards: 2 });
  });
});
