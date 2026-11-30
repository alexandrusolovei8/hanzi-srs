import { describe, expect, it } from 'vitest';
import { CardState, type Card } from './card.ts';
import { studyDay } from './day.ts';
import {
  buildQueue,
  countNewIntroduced,
  DEFAULT_QUEUE_SETTINGS,
  type QueueInput,
} from './queue.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// 2026-03-02 10:00 Madrid (09:00 UTC); study day runs 04:00 → 04:00 local.
const NOW = Date.UTC(2026, 2, 2, 9);
const DAY = studyDay(NOW, { timeZone: 'Europe/Madrid', cutoffHour: 4 });

let seq = 0;
function card(state: CardState, dueAt: number, extra: Partial<Card> = {}): Card {
  seq++;
  return makeCard(fakeDeps(), `w${String(seq)}`, 'recognition', {
    id: `c${String(seq).padStart(3, '0')}`,
    state,
    dueAt,
    createdAt: seq,
    ...extra,
  });
}

function queue(cards: Card[], overrides: Partial<QueueInput> = {}) {
  return buildQueue({
    cards,
    now: NOW,
    day: DAY,
    newIntroducedToday: 0,
    settings: DEFAULT_QUEUE_SETTINGS,
    ...overrides,
  });
}

const ids = (cards: readonly Card[]) => cards.map((c) => c.id);

describe('buildQueue — what is due today', () => {
  it('review cards due before the next cutoff are due today, even if later than now', () => {
    const overdue = card(CardState.Review, NOW - 3 * 24 * HOUR);
    const tonight = card(CardState.Review, DAY.end - MINUTE); // 03:59 tomorrow morning
    const tomorrow = card(CardState.Review, DAY.end);
    expect(ids(queue([tomorrow, tonight, overdue]).cards)).toEqual([overdue.id, tonight.id]);
  });

  it('learning cards are due by exact time: not before their minute comes', () => {
    const dueNow = card(CardState.Learning, NOW);
    const inFiveMin = card(CardState.Relearning, NOW + 5 * MINUTE);
    const review = card(CardState.Review, NOW - HOUR);
    expect(ids(queue([inFiveMin, review, dueNow]).cards)).toEqual([dueNow.id, review.id]);
  });

  it('orders: learning due now, then reviews (most overdue first) with one new card every 4', () => {
    const learning = card(CardState.Relearning, NOW - MINUTE);
    const reviews = [5, 1, 4, 2, 3, 6].map((h) => card(CardState.Review, NOW - h * HOUR));
    const fresh = [card(CardState.New, NOW), card(CardState.New, NOW)];
    const result = queue([...fresh, ...reviews, learning]);
    const byOverdue = [...reviews].sort((a, b) => a.dueAt - b.dueAt);
    expect(ids(result.cards)).toEqual(
      ids([
        learning,
        ...byOverdue.slice(0, 4),
        fresh[0] as Card,
        ...byOverdue.slice(4),
        fresh[1] as Card,
      ]),
    );
    expect(result.counts).toEqual({ learning: 1, review: 6, new: 2 });
  });

  it('breaks ties deterministically: same due → oldest first; same creation → by id', () => {
    const r2 = card(CardState.Review, NOW - HOUR, { createdAt: 2 });
    const r1 = card(CardState.Review, NOW - HOUR, { createdAt: 1 });
    const nB = card(CardState.New, NOW, { createdAt: 5, id: 'n-b' });
    const nA = card(CardState.New, NOW, { createdAt: 5, id: 'n-a' });
    expect(ids(queue([nB, r2, nA, r1]).cards)).toEqual([r1.id, r2.id, 'n-a', 'n-b']);
  });

  it('caps new cards at the daily limit minus those already introduced today', () => {
    const fresh = Array.from({ length: 5 }, () => card(CardState.New, NOW));
    const settings = { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 3 };
    expect(queue(fresh, { settings }).counts.new).toBe(3);
    expect(ids(queue(fresh, { settings, newIntroducedToday: 2 }).cards)).toEqual(
      ids(fresh.slice(0, 1)),
    );
    expect(queue(fresh, { settings, newIntroducedToday: 7 }).cards).toEqual([]);
  });
});

describe('buildQueue — learn-ahead window and "come back later"', () => {
  it('shows learning cards due within 20 min early when nothing else is left', () => {
    const soon = card(CardState.Learning, NOW + 15 * MINUTE);
    const result = queue([soon]);
    expect(ids(result.cards)).toEqual([soon.id]);
    expect(result.waitUntil).toBeUndefined();
  });

  it('does not learn ahead while other cards are due', () => {
    const soon = card(CardState.Learning, NOW + 15 * MINUTE);
    const review = card(CardState.Review, NOW - HOUR);
    expect(ids(queue([soon, review]).cards)).toEqual([review.id]);
  });

  it('returns waitUntil when the only remaining card is a learning card beyond the window', () => {
    const later = card(CardState.Learning, NOW + 45 * MINUTE);
    const muchLater = card(CardState.Learning, NOW + 2 * HOUR);
    expect(queue([muchLater, later])).toEqual({
      cards: [],
      counts: { learning: 0, review: 0, new: 0 },
      waitUntil: later.dueAt,
    });
  });

  it('has nothing to wait for when the next learning card belongs to the next study day', () => {
    const tomorrow = card(CardState.Learning, DAY.end + MINUTE);
    const result = queue([tomorrow]);
    expect(result.cards).toEqual([]);
    expect(result.waitUntil).toBeUndefined();
  });
});

describe('buildQueue — invalid interleave setting', () => {
  it('terminates and keeps every card when reviewsPerNew is 0, negative or not a number', () => {
    const review = card(CardState.Review, NOW - HOUR);
    const review2 = card(CardState.Review, NOW - MINUTE);
    const fresh = card(CardState.New, NOW);
    for (const reviewsPerNew of [0, -1, Number.NaN]) {
      const settings = { ...DEFAULT_QUEUE_SETTINGS, reviewsPerNew };
      // Reviews left after the new cards run out: the case that never returned.
      expect(ids(queue([review], { settings }).cards)).toEqual([review.id]);
      expect(ids(queue([review, review2, fresh], { settings }).cards)).toEqual([
        review.id,
        fresh.id,
        review2.id,
      ]);
    }
  });
});

describe('countNewIntroduced (from the append-only ReviewLog)', () => {
  it('counts each card whose pre-review state was New, inside the study day, once', () => {
    const deps = fakeDeps();
    const a = card(CardState.New, NOW);
    const b = card(CardState.New, NOW);
    const learning = card(CardState.Learning, NOW);
    const logs = [
      makeReviewLog(deps, a, { reviewedAt: DAY.start }), // first rating of a: counts
      makeReviewLog(deps, a, { reviewedAt: DAY.start + MINUTE }), // same card again (still New snapshot)
      makeReviewLog(deps, b, { reviewedAt: DAY.end - 1 }), // b, last ms of the day: counts
      makeReviewLog(deps, b, { reviewedAt: DAY.start - 1 }), // yesterday: ignored
      makeReviewLog(deps, learning, { reviewedAt: NOW }), // was Learning: not new
    ];
    expect(countNewIntroduced(logs, DAY)).toBe(2);
    expect(countNewIntroduced([], DAY)).toBe(0);
  });
});

describe('countNewIntroduced with merged duplicates', () => {
  it('counts two cards of the same word and kind once when the lookup knows them', () => {
    const deps = fakeDeps();
    // Both devices introduced their own production card of w1 today; a merge kept one.
    const mine = card(CardState.New, NOW, { wordId: 'w1', kind: 'production' });
    const theirs = card(CardState.New, NOW, { wordId: 'w1', kind: 'production' });
    const other = card(CardState.New, NOW, { wordId: 'w1', kind: 'recognition' });
    const logs = [mine, theirs, other].map((c) => makeReviewLog(deps, c, { reviewedAt: NOW }));
    const lookup = new Map([mine, theirs, other].map((c) => [c.id, c]));
    expect(countNewIntroduced(logs, DAY, lookup)).toBe(2);
    // Without the lookup every card id stands for itself.
    expect(countNewIntroduced(logs, DAY)).toBe(3);
  });
});
