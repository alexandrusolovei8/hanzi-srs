import { describe, expect, it } from 'vitest';
import { CardState, type Card } from './card.ts';
import { studyDay } from './day.ts';
import {
  buildQueue,
  countNewIntroduced,
  countReviewsDone,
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

describe('buildQueue — maximum reviews per day (SPEC §5 "Settings")', () => {
  const withMax = (maxReviewsPerDay: number) => ({ ...DEFAULT_QUEUE_SETTINGS, maxReviewsPerDay });
  const reviewsDue = (n: number) =>
    Array.from({ length: n }, (_, i) => card(CardState.Review, NOW - (i + 1) * HOUR));

  it('queues at most the limit of Review-state cards and says the limit was reached', () => {
    // SPEC §5 Settings: cap on Review-state cards per study day.
    const result = queue(reviewsDue(3), { settings: withMax(2) });
    expect(result.counts.review).toBe(2);
    expect(result.cards).toHaveLength(2);
    expect(result.reviewLimitReached).toBe(2);
  });

  it('subtracts the reviews already done today', () => {
    // SPEC §5 Settings: counts the cards rated in the study day whose pre-review state was Review.
    const result = queue(reviewsDue(3), { settings: withMax(3), reviewsDoneToday: 1 });
    expect(result.counts.review).toBe(2);
    expect(result.reviewLimitReached).toBe(3);
  });

  it('queues no more Review-state cards once the limit is reached', () => {
    // SPEC §5 Settings: "When it is reached, no more Review-state cards are queued that day".
    const result = queue(reviewsDue(2), { settings: withMax(2), reviewsDoneToday: 2 });
    expect(result.cards).toEqual([]);
    expect(result.reviewLimitReached).toBe(2);
    expect(queue(reviewsDue(2), { settings: withMax(2), reviewsDoneToday: 5 }).cards).toEqual([]);
  });

  it('does not affect learning, relearning and new cards', () => {
    // SPEC §5 Settings: "learning, relearning and new cards are not affected".
    const learning = card(CardState.Learning, NOW - MINUTE);
    const relearning = card(CardState.Relearning, NOW - 2 * MINUTE);
    const fresh = [card(CardState.New, NOW), card(CardState.New, NOW)];
    const result = queue([...reviewsDue(3), learning, relearning, ...fresh], {
      settings: withMax(1),
      reviewsDoneToday: 1,
    });
    expect(result.counts).toEqual({ learning: 2, review: 0, new: 2 });
    expect(ids(result.cards).sort()).toEqual(ids([learning, relearning, ...fresh]).sort());
    expect(result.reviewLimitReached).toBe(1);
  });

  it('0 = no review cards', () => {
    // SPEC §5 Settings: "integer 0–9999 (0 = no review cards)".
    const fresh = card(CardState.New, NOW);
    const result = queue([...reviewsDue(2), fresh], { settings: withMax(0) });
    expect(ids(result.cards)).toEqual([fresh.id]);
    expect(result.counts.review).toBe(0);
    expect(result.reviewLimitReached).toBe(0);
  });

  it('reviewLimitReached is unset when no review card due today is held back', () => {
    // SPEC §5 Settings: the message shows "whenever review cards due today are held back".
    expect(queue(reviewsDue(3), { settings: withMax(3) }).reviewLimitReached).toBeUndefined();
    expect(
      queue(reviewsDue(2), { settings: withMax(3), reviewsDoneToday: 1 }).reviewLimitReached,
    ).toBeUndefined();
    // Limit used up, but nothing due today is waiting: nothing is held back.
    const tomorrow = card(CardState.Review, DAY.end);
    const fresh = card(CardState.New, NOW);
    const result = queue([tomorrow, fresh], { settings: withMax(2), reviewsDoneToday: 2 });
    expect(ids(result.cards)).toEqual([fresh.id]);
    expect(result.reviewLimitReached).toBeUndefined();
    expect(queue([], { settings: withMax(0) }).reviewLimitReached).toBeUndefined();
  });
});

describe('buildQueue — the review limit keeps the earliest-due cards (SPEC §5 "Settings")', () => {
  const withMax = (maxReviewsPerDay: number) => ({ ...DEFAULT_QUEUE_SETTINGS, maxReviewsPerDay });

  it('keeps the review cards due earliest, in the usual order', () => {
    // SPEC §5 Settings: "When the limit cuts the due review cards, the ones kept are those due
    // earliest (the queue's usual order)".
    const laterToday = card(CardState.Review, NOW + 3 * HOUR);
    const oneHourAgo = card(CardState.Review, NOW - HOUR);
    const threeDaysAgo = card(CardState.Review, NOW - 3 * 24 * HOUR);
    const yesterday = card(CardState.Review, NOW - 24 * HOUR);
    const tonight = card(CardState.Review, DAY.end - MINUTE);
    const result = queue([laterToday, oneHourAgo, tonight, threeDaysAgo, yesterday], {
      settings: withMax(3),
    });
    expect(ids(result.cards)).toEqual([threeDaysAgo.id, yesterday.id, oneHourAgo.id]);
    expect(result.reviewLimitReached).toBe(3);
  });

  it('with reviews already done today, the remaining slots go to the earliest due', () => {
    // SPEC §5 Settings: the kept ones are those due earliest.
    const a = card(CardState.Review, NOW - 2 * HOUR);
    const b = card(CardState.Review, NOW - 5 * HOUR);
    const c = card(CardState.Review, NOW + HOUR);
    const d = card(CardState.Review, NOW - 10 * HOUR);
    const result = queue([a, b, c, d], { settings: withMax(4), reviewsDoneToday: 2 });
    expect(ids(result.cards)).toEqual([d.id, b.id]);
  });
});

describe('buildQueue — tie-break dueAt, then createdAt, then id (SPEC §5 "Settings")', () => {
  const withMax = (maxReviewsPerDay: number) => ({ ...DEFAULT_QUEUE_SETTINGS, maxReviewsPerDay });

  it('review cards with equal dueAt and equal createdAt are ordered by id', () => {
    // SPEC §5 Settings: "The queue orders cards by `dueAt`, then `createdAt`, then `id`".
    const due = NOW - HOUR;
    const rC = card(CardState.Review, due, { createdAt: 7, id: 'r-c' });
    const rA = card(CardState.Review, due, { createdAt: 7, id: 'r-a' });
    const rB = card(CardState.Review, due, { createdAt: 7, id: 'r-b' });
    expect(ids(queue([rC, rA, rB]).cards)).toEqual(['r-a', 'r-b', 'r-c']);
    expect(ids(queue([rB, rC, rA]).cards)).toEqual(['r-a', 'r-b', 'r-c']);
  });

  it('learning cards with equal dueAt and equal createdAt are ordered by id', () => {
    // SPEC §5 Settings: "The queue orders cards by `dueAt`, then `createdAt`, then `id`".
    const due = NOW - MINUTE;
    const lB = card(CardState.Learning, due, { createdAt: 3, id: 'l-b' });
    const lA = card(CardState.Relearning, due, { createdAt: 3, id: 'l-a' });
    expect(ids(queue([lB, lA]).cards)).toEqual(['l-a', 'l-b']);
    expect(ids(queue([lA, lB]).cards)).toEqual(['l-a', 'l-b']);
  });

  it('dueAt wins over createdAt and id; createdAt wins over id', () => {
    // SPEC §5 Settings: order by `dueAt`, then `createdAt`, then `id`.
    const early = card(CardState.Review, NOW - 2 * HOUR, { createdAt: 99, id: 'z' });
    const oldZ = card(CardState.Review, NOW - HOUR, { createdAt: 1, id: 'y' });
    const newA = card(CardState.Review, NOW - HOUR, { createdAt: 2, id: 'a' });
    expect(ids(queue([newA, oldZ, early]).cards)).toEqual(['z', 'y', 'a']);
  });

  it('when the review limit cuts cards with equal dueAt and createdAt, the smaller id is kept', () => {
    // SPEC §5 Settings: "The queue orders cards by `dueAt`, then `createdAt`, then `id`, so the
    // cut is deterministic".
    const due = NOW - HOUR;
    const rB = card(CardState.Review, due, { createdAt: 4, id: 'r-b' });
    const rA = card(CardState.Review, due, { createdAt: 4, id: 'r-a' });
    const rC = card(CardState.Review, due, { createdAt: 4, id: 'r-c' });
    for (const order of [
      [rB, rA, rC],
      [rC, rB, rA],
      [rA, rC, rB],
    ]) {
      const one = queue(order, { settings: withMax(1) });
      expect(ids(one.cards)).toEqual(['r-a']);
      expect(one.reviewLimitReached).toBe(1);
      expect(ids(queue(order, { settings: withMax(2) }).cards)).toEqual(['r-a', 'r-b']);
    }
  });

  it('when the review limit cuts cards with equal dueAt, the older createdAt is kept', () => {
    // SPEC §5 Settings: ties on `dueAt` are broken by `createdAt` before `id`.
    const due = NOW - HOUR;
    const newer = card(CardState.Review, due, { createdAt: 9, id: 'a' });
    const older = card(CardState.Review, due, { createdAt: 8, id: 'b' });
    expect(ids(queue([newer, older], { settings: withMax(1) }).cards)).toEqual(['b']);
  });

  it('with reviews already done today, equal dueAt and createdAt still keep the smaller id', () => {
    // SPEC §5 Settings: deterministic cut by `dueAt`, `createdAt`, `id`.
    const due = NOW - HOUR;
    const rB = card(CardState.Review, due, { createdAt: 4, id: 'r-b' });
    const rA = card(CardState.Review, due, { createdAt: 4, id: 'r-a' });
    const result = queue([rB, rA], { settings: withMax(3), reviewsDoneToday: 2 });
    expect(ids(result.cards)).toEqual(['r-a']);
  });
});

describe('countReviewsDone (SPEC §5 "Settings": maximum reviews per day)', () => {
  it('counts each card whose pre-review state was Review, inside the study day, once', () => {
    const deps = fakeDeps();
    const a = card(CardState.Review, NOW);
    const b = card(CardState.Review, NOW);
    const fresh = card(CardState.New, NOW);
    const learning = card(CardState.Learning, NOW);
    const relearning = card(CardState.Relearning, NOW);
    const logs = [
      makeReviewLog(deps, a, { reviewedAt: DAY.start }), // counts
      makeReviewLog(deps, a, { reviewedAt: DAY.start + MINUTE }), // same card again: once
      makeReviewLog(deps, b, { reviewedAt: DAY.end - 1 }), // last ms of the day: counts
      makeReviewLog(deps, b, { reviewedAt: DAY.start - 1 }), // yesterday: ignored
      makeReviewLog(deps, b, { reviewedAt: DAY.end }), // next study day: ignored
      makeReviewLog(deps, fresh, { reviewedAt: NOW }), // was New: not a review
      makeReviewLog(deps, learning, { reviewedAt: NOW }), // was Learning: not a review
      makeReviewLog(deps, relearning, { reviewedAt: NOW }), // was Relearning: not a review
    ];
    expect(countReviewsDone(logs, DAY)).toBe(2);
    expect(countReviewsDone([], DAY)).toBe(0);
  });

  it('a card rated Again (Review → Relearning) and rated again counts once', () => {
    const deps = fakeDeps();
    const lapsed = card(CardState.Review, NOW);
    const logs = [
      makeReviewLog(deps, lapsed, { reviewedAt: NOW }),
      makeReviewLog(deps, { ...lapsed, state: CardState.Relearning }, { reviewedAt: NOW + MINUTE }),
    ];
    expect(countReviewsDone(logs, DAY)).toBe(1);
  });

  it('counts per word and kind: inactive duplicates known to the lookup count once', () => {
    // SPEC §5 Settings: "counts the cards (per word and kind, cardGroupKey)".
    const deps = fakeDeps();
    const mine = card(CardState.Review, NOW, { wordId: 'w1', kind: 'recognition' });
    const theirs = card(CardState.Review, NOW, {
      wordId: 'w1',
      kind: 'recognition',
      deletedAt: NOW,
    });
    const other = card(CardState.Review, NOW, { wordId: 'w1', kind: 'production' });
    const logs = [mine, theirs, other].map((c) => makeReviewLog(deps, c, { reviewedAt: NOW }));
    const lookup = new Map([mine, theirs, other].map((c) => [c.id, c]));
    expect(countReviewsDone(logs, DAY, lookup)).toBe(2);
    // Without the lookup every card id stands for itself.
    expect(countReviewsDone(logs, DAY)).toBe(3);
  });
});
