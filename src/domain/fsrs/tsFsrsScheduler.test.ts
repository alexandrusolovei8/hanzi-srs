import { describe, expect, it } from 'vitest';
import { CardState, Grade, type Card } from '../card.ts';
import { DEFAULT_SCHEDULER_SETTINGS, type Scheduler } from '../scheduler.ts';
import { fakeDeps } from '../test-utils/fakes.ts';
import { makeCard } from '../test-utils/fixtures.ts';
import { createTsFsrsSchedulerFactory, type TsFsrsLoader } from './tsFsrsScheduler.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.UTC(2026, 2, 1, 9, 0); // 2026-03-01 09:00 UTC

async function realScheduler(): Promise<Scheduler> {
  const created = await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS);
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

function newCard(id = 'card-1'): Card {
  return makeCard(fakeDeps(), 'word-1', 'recognition', { id, dueAt: T0, createdAt: T0 });
}

function review(scheduler: Scheduler, card: Card, grade: Grade, now: number): Card {
  const next = scheduler.review(card, grade, now);
  if (!next.ok) throw new Error(next.error.message);
  return { ...card, ...next.value };
}

/** Reviews with Good whenever the card comes due until it graduates to the Review state. */
function graduate(scheduler: Scheduler, card: Card): Card {
  let current = card;
  for (let i = 0; i < 10 && current.state !== CardState.Review; i++) {
    current = review(scheduler, current, Grade.Good, current.dueAt);
  }
  expect(current.state).toBe(CardState.Review);
  return current;
}

describe('ts-fsrs scheduler adapter (FSRS-7, behaviour with a simulated clock)', () => {
  it('a new card enters learning on Again/Hard/Good, due again within minutes', async () => {
    const scheduler = await realScheduler();
    for (const grade of [Grade.Again, Grade.Hard, Grade.Good]) {
      const next = review(scheduler, newCard(), grade, T0);
      expect(next.state).toBe(CardState.Learning);
      expect(next.dueAt).toBeGreaterThan(T0);
      expect(next.dueAt - T0).toBeLessThanOrEqual(10 * MINUTE); // learning steps 1m, 10m
      expect(next.reps).toBe(1);
    }
  });

  it('Easy on a new card skips learning and graduates to review (days away)', async () => {
    const scheduler = await realScheduler();
    const easy = review(scheduler, newCard(), Grade.Easy, T0);
    expect(easy.state).toBe(CardState.Review);
    expect(easy.dueAt - T0).toBeGreaterThan(DAY);
  });

  it('Good pushes the next review further than Again (new card)', async () => {
    const scheduler = await realScheduler();
    const again = review(scheduler, newCard(), Grade.Again, T0);
    const good = review(scheduler, newCard(), Grade.Good, T0);
    expect(good.dueAt).toBeGreaterThan(again.dueAt);
  });

  it('on a review card, Good lengthens the interval and Again resets it to relearning', async () => {
    const scheduler = await realScheduler();
    const graduated = graduate(scheduler, newCard());
    const now = graduated.dueAt;

    const good = review(scheduler, graduated, Grade.Good, now);
    expect(good.state).toBe(CardState.Review);
    expect(good.scheduledDays).toBeGreaterThan(graduated.scheduledDays);
    expect(good.lapses).toBe(graduated.lapses);

    const again = review(scheduler, graduated, Grade.Again, now);
    expect(again.state).toBe(CardState.Relearning);
    expect(again.lapses).toBe(graduated.lapses + 1);
    expect(again.dueAt - now).toBeLessThan(DAY);
    expect(good.dueAt).toBeGreaterThan(again.dueAt);
  });

  it('converts dates: epoch ms in and out, lastReviewAt set to the review time', async () => {
    const scheduler = await realScheduler();
    const first = review(scheduler, newCard(), Grade.Good, T0);
    expect(typeof first.dueAt).toBe('number');
    expect(first.lastReviewAt).toBe(T0);
    expect(first.stabilityFast).toBeGreaterThan(0); // FSRS-7 field is mapped, not dropped

    const second = review(scheduler, first, Grade.Good, first.dueAt);
    expect(second.lastReviewAt).toBe(first.dueAt);
  });

  it('is deterministic for the same card, rating and time (fuzz is seeded by card id)', async () => {
    const scheduler = await realScheduler();
    const a = graduate(scheduler, newCard('same'));
    const b = graduate(scheduler, newCard('same'));
    expect(review(scheduler, a, Grade.Good, a.dueAt)).toEqual(
      review(scheduler, b, Grade.Good, b.dueAt),
    );
  });
});

describe('ts-fsrs scheduler creation errors', () => {
  it('rejects an invalid desired retention without loading the library', async () => {
    let loaded = false;
    const factory = createTsFsrsSchedulerFactory(() => {
      loaded = true;
      return import('ts-fsrs');
    });
    const result = await factory({ ...DEFAULT_SCHEDULER_SETTINGS, desiredRetention: 1 });
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid-settings' } });
    expect(loaded).toBe(false);
  });

  it('returns "unavailable" when the lazy chunk fails to load (e.g. offline)', async () => {
    const failingLoad: TsFsrsLoader = () => Promise.reject(new Error('Failed to fetch chunk'));
    const result = await createTsFsrsSchedulerFactory(failingLoad)(DEFAULT_SCHEDULER_SETTINGS);
    expect(result).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'Failed to fetch chunk' },
    });
  });

  it('returns "unavailable" when the async scheduler creation rejects', async () => {
    const loader: TsFsrsLoader = () =>
      Promise.resolve({
        DefaultScheduler: () => Promise.reject(new Error('model init failed')),
      } as unknown as Awaited<ReturnType<TsFsrsLoader>>);
    const result = await createTsFsrsSchedulerFactory(loader)(DEFAULT_SCHEDULER_SETTINGS);
    expect(result).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
  });

  it('returns "invalid-card" instead of throwing when the library rejects a card', async () => {
    const loader: TsFsrsLoader = () =>
      Promise.resolve({
        DefaultScheduler: () =>
          Promise.resolve({
            review: () => {
              // eslint-disable-next-line @typescript-eslint/only-throw-error -- a library may throw non-Errors; the adapter must report them too
              throw 'bad card';
            },
          }),
      } as unknown as Awaited<ReturnType<TsFsrsLoader>>);
    const created = await createTsFsrsSchedulerFactory(loader)(DEFAULT_SCHEDULER_SETTINGS);
    if (!created.ok) throw new Error('expected a scheduler');
    expect(created.value.review(newCard(), Grade.Good, T0)).toEqual({
      ok: false,
      error: { kind: 'invalid-card', message: 'bad card' },
    });
  });
});
