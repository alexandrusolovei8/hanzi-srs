import { describe, expect, it } from 'vitest';
import type { StudyDay } from './day.ts';
import { reviewedToday } from './stats.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';

const DAY: StudyDay = { key: '2026-03-02', start: 1_000, end: 2_000 };

describe('reviewedToday (SPEC §5 "Statistics")', () => {
  it('counts ratings and distinct cards of the study day only', () => {
    const deps = fakeDeps();
    const a = makeCard(deps, 'w1');
    const b = makeCard(deps, 'w2');
    const logs = [
      makeReviewLog(deps, a, { reviewedAt: 999 }), // yesterday
      makeReviewLog(deps, a, { reviewedAt: 1_000 }),
      makeReviewLog(deps, a, { reviewedAt: 1_500 }),
      makeReviewLog(deps, b, { reviewedAt: 1_999 }),
      makeReviewLog(deps, b, { reviewedAt: 2_000 }), // next study day
    ];
    expect(reviewedToday(logs, DAY)).toEqual({ cards: 2, ratings: 3 });
  });

  it('counts merged duplicates of the same word and kind once (lookup with inactive cards)', () => {
    const deps = fakeDeps();
    const mine = makeCard(deps, 'w1');
    const theirs = makeCard(deps, 'w1', 'recognition', { deletedAt: 0 });
    const production = makeCard(deps, 'w1', 'production');
    const logs = [mine, theirs, production].map((c) =>
      makeReviewLog(deps, c, { reviewedAt: 1_200 }),
    );
    const lookup = new Map([mine, theirs, production].map((c) => [c.id, c]));
    expect(reviewedToday(logs, DAY, lookup)).toEqual({ cards: 2, ratings: 3 });
    // Without the lookup every card id counts on its own.
    expect(reviewedToday(logs, DAY)).toEqual({ cards: 3, ratings: 3 });
  });

  it('is zero without logs', () => {
    expect(reviewedToday([], DAY)).toEqual({ cards: 0, ratings: 0 });
  });
});
