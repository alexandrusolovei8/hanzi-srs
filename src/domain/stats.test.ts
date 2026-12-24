import { describe, expect, it } from 'vitest';
import { CardState, Grade } from './card.ts';
import type { StudyDay } from './day.ts';
import { createWord } from './word.ts';
import { buildStatistics, heatLevel, reviewedToday, streaks, weekdayOf } from './stats.ts';
import { fakeClock, fakeDeps } from './test-utils/fakes.ts';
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

const DAY_MS = 24 * 60 * 60_000;

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe('streaks', () => {
  it('counts the run up to today and the longest run ever (today first)', () => {
    expect(streaks([2, 1, 0, 4, 4, 4, 0, 1])).toEqual({ current: 2, best: 3 });
  });

  it('keeps the streak alive while today is not studied yet', () => {
    expect(streaks([0, 1, 1, 0])).toEqual({ current: 2, best: 2 });
    expect(streaks([0, 0, 1, 1])).toEqual({ current: 0, best: 2 });
  });

  it('is zero without reviews', () => {
    expect(streaks([])).toEqual({ current: 0, best: 0 });
    expect(streaks([0, 0])).toEqual({ current: 0, best: 0 });
  });
});

describe('heatLevel', () => {
  it('spreads the days over four inks, and leaves empty days blank', () => {
    expect([0, 1, 5, 6, 10, 15, 20].map((n) => heatLevel(n, 20))).toEqual([0, 1, 1, 2, 2, 3, 4]);
    expect(heatLevel(3, 0)).toBe(0);
  });
});

describe('buildStatistics', () => {
  // Thursday 24 December 2026, 12:00 UTC.
  const NOW = Date.UTC(2026, 11, 24, 12);
  const daySettings = { timeZone: 'UTC', cutoffHour: 4 };

  function setup() {
    const deps = fakeDeps(fakeClock(NOW));
    const word = unwrap(
      createWord(deps, {
        deckId: 'deck',
        hanzi: '你好',
        pinyin: 'nǐ hǎo',
        meaning: 'hello',
        meaningSource: 'user',
      }),
    );
    const card = makeCard(deps, word.id, 'recognition', {
      state: CardState.Review,
      dueAt: NOW - 3 * DAY_MS,
      lapses: 1,
    });
    const log = (
      daysAgo: number,
      rating: Grade = Grade.Good,
      state: CardState = CardState.Review,
    ) =>
      makeReviewLog(deps, card, {
        rating,
        reviewedAt: NOW - daysAgo * DAY_MS,
        fsrs: { ...makeReviewLog(deps, card).fsrs, state },
      });
    return { deps, word, card, log };
  }

  it('has nothing to say about an empty history, and still lays out the weeks', () => {
    const stats = buildStatistics({ now: NOW, daySettings, words: [], cards: [], logs: [] });
    expect(stats).toMatchObject({
      currentStreak: 0,
      bestStreak: 0,
      totalReviews: 0,
      retention: undefined,
      weakWords: [],
    });
    // 11 full weeks and this week up to Thursday, starting on a Monday.
    expect(stats.activity).toHaveLength(11 * 7 + 4);
    expect(weekdayOf(stats.activity[0]?.key ?? '')).toBe(0);
    expect(stats.activity.at(-1)).toEqual({ key: '2026-12-24', count: 0 });
    expect(stats.forecast.map((d) => d.count)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(stats.forecast[6]?.key).toBe('2026-12-30');
  });

  it('counts activity by study day, streaks past the heatmap, retention and weak words', () => {
    const { word, card, log } = setup();
    const logs = [
      log(0, Grade.Again),
      log(0),
      log(1),
      log(2, Grade.Good, CardState.Learning), // not a recall: left out of retention
      // A five-day run long ago, outside every window.
      ...[200, 201, 202, 203, 204].map((n) => log(n)),
      log(-3), // a clock that was ahead: not part of the history
    ];
    const stats = buildStatistics({ now: NOW, daySettings, words: [word], cards: [card], logs });

    expect(stats.currentStreak).toBe(3);
    expect(stats.bestStreak).toBe(5);
    expect(stats.totalReviews).toBe(10);
    expect(stats.activity.slice(-3).map((d) => d.count)).toEqual([1, 1, 2]);
    // Recalls of the last 30 days: today (×2) and yesterday; one was forgotten.
    expect(stats.retentionReviews).toBe(3);
    expect(stats.retention).toBeCloseTo(2 / 3);
    // Every rating of the window, the one dated ahead included.
    expect(stats.weakWords).toEqual([{ word, again: 1, ratings: 5, lapses: 1 }]);
  });

  it('a late-night review belongs to the previous study day', () => {
    const { word, card, log } = setup();
    const late = { ...log(0), reviewedAt: Date.UTC(2026, 11, 24, 2) };
    const stats = buildStatistics({
      now: NOW,
      daySettings,
      words: [word],
      cards: [card],
      logs: [late],
    });
    expect(stats.activity.slice(-2).map((d) => d.count)).toEqual([1, 0]);
  });

  it('forecasts scheduled cards, overdue ones today; new, deleted and hidden cards are left out', () => {
    const { deps, word, card } = setup();
    const long = unwrap(
      createWord(deps, {
        deckId: 'deck',
        hanzi: '我们都很好',
        pinyin: '',
        meaning: 'we are all fine',
        meaningSource: 'user',
      }),
    );
    const at = (days: number, overrides = {}) =>
      makeCard(deps, word.id, 'recognition', {
        state: CardState.Review,
        dueAt: NOW + days * DAY_MS,
        ...overrides,
      });
    const cards = [
      card, // overdue
      at(0),
      at(2),
      at(6),
      at(7), // beyond the week
      at(1, { state: CardState.New }),
      at(1, { deletedAt: NOW }),
      makeCard(deps, long.id, 'production', { state: CardState.Review, dueAt: NOW }),
      makeCard(deps, 'gone', 'recognition', { state: CardState.Review, dueAt: NOW }),
    ];
    const stats = buildStatistics({
      now: NOW,
      daySettings,
      words: [word, long],
      cards,
      logs: [],
    });
    expect(stats.forecast.map((d) => d.count)).toEqual([2, 0, 1, 0, 0, 0, 1]);
  });
});
