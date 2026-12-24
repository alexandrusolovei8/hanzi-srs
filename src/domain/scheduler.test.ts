import { describe, expect, it } from 'vitest';
import { CardState, Grade } from './card.ts';
import { err, ok } from './result.ts';
import {
  DEFAULT_SCHEDULER_SETTINGS,
  previewIntervals,
  rateCard,
  validateSchedulerSettings,
  type Scheduler,
} from './scheduler.ts';
import { fakeClock, fakeDeps } from './test-utils/fakes.ts';
import { makeCard } from './test-utils/fixtures.ts';

const T0 = Date.UTC(2026, 2, 1, 9, 0);

/** Deterministic stand-in: every rating schedules the card 10 minutes later in Learning. */
const stubScheduler: Scheduler = {
  review: (card, _grade, now) =>
    ok({
      ...card,
      dueAt: now + 600_000,
      lastReviewAt: now,
      stability: 1,
      stabilityFast: 0.5,
      difficulty: 5,
      learningStep: 1,
      state: CardState.Learning,
      reps: card.reps + 1,
    }),
};

describe('validateSchedulerSettings', () => {
  it('accepts the default and rejects retention outside (0, 1)', () => {
    expect(validateSchedulerSettings(DEFAULT_SCHEDULER_SETTINGS).ok).toBe(true);
    for (const desiredRetention of [0, 1, -0.1, 1.5, Number.NaN]) {
      expect(
        validateSchedulerSettings({ ...DEFAULT_SCHEDULER_SETTINGS, desiredRetention }),
      ).toMatchObject({
        ok: false,
        error: { kind: 'invalid-settings' },
      });
    }
  });
});

describe('rateCard', () => {
  it('returns the updated card and a ReviewLog with the pre-review snapshot', () => {
    const deps = fakeDeps(fakeClock(T0));
    const card = makeCard(deps, 'word-1');
    deps.clock.advance(5000);

    const result = rateCard(stubScheduler, deps, card, Grade.Good, 4321.6);
    if (!result.ok) throw new Error('expected ok');
    const { card: updated, log } = result.value;

    expect(updated).toMatchObject({
      id: card.id,
      wordId: 'word-1',
      kind: 'recognition',
      createdAt: card.createdAt,
      updatedAt: T0 + 5000,
      state: CardState.Learning,
      lastReviewAt: T0 + 5000,
      reps: 1,
    });
    expect(log).toMatchObject({
      cardId: card.id,
      rating: Grade.Good,
      reviewedAt: T0 + 5000,
      durationMs: 4322,
      createdAt: T0 + 5000,
      updatedAt: T0 + 5000,
    });
    expect(log.fsrs).toEqual({
      dueAt: card.dueAt,
      stability: 0,
      stabilityFast: 0,
      difficulty: 0,
      scheduledDays: 0,
      learningStep: 0,
      state: CardState.New,
    });
    expect(log.id).not.toBe(card.id);
  });

  it('keeps lastReviewAt in the snapshot when the card was reviewed before; clamps negative durations', () => {
    const deps = fakeDeps(fakeClock(T0));
    const card = makeCard(deps, 'word-1', 'recognition', { lastReviewAt: T0 - 1000 });
    const result = rateCard(stubScheduler, deps, card, Grade.Again, -50);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.log.fsrs.lastReviewAt).toBe(T0 - 1000);
    expect(result.value.log.durationMs).toBe(0);
  });

  it('caps durationMs at 60 s (SPEC §5 "Review session": answer time)', () => {
    const deps = fakeDeps(fakeClock(T0));
    const card = makeCard(deps, 'word-1');
    const result = rateCard(stubScheduler, deps, card, Grade.Good, 10 * 60_000);
    if (!result.ok) throw new Error('expected ok');
    expect(result.value.log.durationMs).toBe(60_000);
  });

  it('propagates scheduler errors and builds nothing', () => {
    const failing: Scheduler = {
      review: () => err({ kind: 'invalid-card', message: 'NaN stability' }),
    };
    const deps = fakeDeps();
    const result = rateCard(failing, deps, makeCard(deps, 'w'), Grade.Good, 1000);
    expect(result).toEqual({
      ok: false,
      error: { kind: 'invalid-card', message: 'NaN stability' },
    });
  });
});

describe('previewIntervals', () => {
  const card = makeCard(fakeDeps(), 'word');

  it('gives the wait each grade would lead to, without changing the card', () => {
    const before = { ...card };
    expect(previewIntervals(stubScheduler, card, T0)).toEqual({
      [Grade.Again]: 600_000,
      [Grade.Hard]: 600_000,
      [Grade.Good]: 600_000,
      [Grade.Easy]: 600_000,
    });
    expect(card).toEqual(before);
  });

  it('leaves out a grade the scheduler cannot compute', () => {
    const failing: Scheduler = {
      review: (c, grade, now) =>
        grade === Grade.Easy
          ? err({ kind: 'invalid-card', message: 'no' })
          : stubScheduler.review(c, grade, now),
    };
    expect(Object.keys(previewIntervals(failing, card, T0))).toEqual(['1', '2', '3']);
  });
});
