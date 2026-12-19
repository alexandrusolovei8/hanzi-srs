import { describe, expect, it, vi } from 'vitest';
import { CardState, Grade, type Card } from '../../domain/card.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { DEFAULT_QUEUE_SETTINGS } from '../../domain/queue.ts';
import { err } from '../../domain/result.ts';
import { DEFAULT_SCHEDULER_SETTINGS, type Scheduler } from '../../domain/scheduler.ts';
import { DEFAULT_SETTINGS, settingsToInput, type SettingsInput } from '../../domain/settings.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { makeCard, makeReviewLog } from '../../domain/test-utils/fixtures.ts';
import { createRepositories } from './index.ts';
import { createTestDb } from '../test-utils/testDb.ts';
import { unwrap } from '../test-utils/setup.ts';

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
const TZ = 'Europe/Madrid';
// 2026-03-02 10:00 Madrid; the study day runs 04:00 → 04:00 local.
const T0 = Date.UTC(2026, 2, 2, 9);

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

async function scheduler(): Promise<Scheduler> {
  return unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
}

/** A fresh app over a (possibly existing) fake IndexedDB, sharing one clock and id sequence. */
function openApp(shared?: ReturnType<typeof createShared>) {
  const s = shared ?? createShared();
  const { db } = createTestDb({ indexedDB: s.indexedDB });
  return { ...s, db, repos: createRepositories(db, s.deps), shared: s };
}

function createShared() {
  const { indexedDB } = createTestDb();
  return { indexedDB, deps: { clock: fakeClock(T0), newId: sequentialIds() } };
}

async function appWithWords(...hanzi: string[]) {
  const app = openApp();
  unwrap(
    await app.repos.imports.commit({ kind: 'new', name: 'HSK 1' }, hanzi.map(candidate), {
      updateChanged: false,
    }),
  );
  return app;
}

describe('ReviewRepository.rate — card and ReviewLog are saved together or not at all', () => {
  it('saves the updated card and appends its ReviewLog', async () => {
    const { repos, deps } = await appWithWords('你好');
    const [card] = await repos.cards.listActive();
    if (!card) throw new Error('setup');

    deps.clock.advance(3000);
    const updated = unwrap(await repos.review.rate(await scheduler(), card.id, Grade.Good, 2500));

    expect(await repos.cards.getActive(card.id)).toEqual(updated);
    expect(updated).toMatchObject({ state: CardState.Learning, reps: 1, lastReviewAt: T0 + 3000 });
    const logs = await repos.reviewLogs.listByCard(card.id);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ rating: Grade.Good, durationMs: 2500, reviewedAt: T0 + 3000 });
    expect(logs[0]?.fsrs.state).toBe(CardState.New); // pre-review snapshot
  });

  it('rolls back the card update when appending the ReviewLog fails', async () => {
    const { repos, db } = await appWithWords('你好');
    const [card] = await repos.cards.listActive();
    if (!card) throw new Error('setup');
    vi.spyOn(db.reviewLogs, 'add').mockRejectedValueOnce(new Error('QuotaExceededError'));

    const result = await repos.review.rate(await scheduler(), card.id, Grade.Good, 1000);

    expect(result).toEqual({
      ok: false,
      error: { kind: 'write-failed', message: 'QuotaExceededError' },
    });
    expect(await repos.cards.getActive(card.id)).toEqual(card); // unchanged
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('writes nothing when the scheduler rejects the card or the card does not exist', async () => {
    const { repos, db } = await appWithWords('你好');
    const [card] = await repos.cards.listActive();
    if (!card) throw new Error('setup');
    const failing: Scheduler = { review: () => err({ kind: 'invalid-card', message: 'NaN' }) };

    expect(await repos.review.rate(failing, card.id, Grade.Good, 1000)).toEqual({
      ok: false,
      error: { kind: 'scheduler', error: { kind: 'invalid-card', message: 'NaN' } },
    });
    expect(await repos.review.rate(failing, 'missing', Grade.Good, 1000)).toEqual({
      ok: false,
      error: { kind: 'not-found', id: 'missing' },
    });
    expect(await repos.cards.getActive(card.id)).toEqual(card);
    expect(await db.reviewLogs.count()).toBe(0);
  });
});

describe('review session, end to end with a simulated clock and real FSRS', () => {
  it('import → learn three new words → they graduate → summary; resumable after closing the app', async () => {
    const app = await appWithWords('你好', '谢谢', '朋友');
    const fsrs = await scheduler();

    // Start: three new cards, nothing else.
    let state = await app.repos.review.load(TZ);
    expect(state.queue.counts).toEqual({ learning: 0, review: 0, new: 3 });
    expect(state.session.startedAt).toBe(T0);

    // First pass: Good on each new card → learning, due in 10 minutes.
    for (const card of state.queue.cards) {
      app.deps.clock.advance(5000);
      const next = unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Good, 4000));
      expect(next.state).toBe(CardState.Learning);
    }

    // Nothing due right now except learning cards inside the 20-min learn-ahead window.
    state = await app.repos.review.load(TZ);
    expect(state.queue.counts).toEqual({ learning: 3, review: 0, new: 0 });

    // The user closes the app; a new instance over the same IndexedDB resumes the same session.
    const reopened = openApp(app.shared);
    app.deps.clock.advance(10 * MINUTE);
    state = await reopened.repos.review.load(TZ);
    expect(state.session.startedAt).toBe(T0);
    expect(state.summary.reviews).toBe(3);
    expect(state.queue.counts.learning).toBe(3);

    // Second pass: Good again → graduate to review, days away.
    for (const card of state.queue.cards) {
      const next = unwrap(await reopened.repos.review.rate(fsrs, card.id, Grade.Good, 3000));
      expect(next.state).toBe(CardState.Review);
      expect(next.dueAt - reopened.deps.clock.now()).toBeGreaterThanOrEqual(DAY_MS);
    }

    state = await reopened.repos.review.load(TZ);
    expect(state.queue.cards).toEqual([]);
    expect(state.queue.waitUntil).toBeUndefined();
    expect(state.summary).toEqual({
      reviews: 6,
      cards: 3,
      newCards: 3,
      byGrade: { 1: 0, 2: 0, 3: 6, 4: 0 },
      totalMs: 3 * 4000 + 3 * 3000,
    });
  });

  it('Again on a review card sends it back to relearning and it is due again today', async () => {
    const app = await appWithWords('你好');
    const fsrs = await scheduler();
    let [card] = (await app.repos.review.load(TZ)).queue.cards;
    if (!card) throw new Error('setup');
    card = unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Easy, 1000)); // → Review
    app.deps.clock.set(card.dueAt);

    const due = (await app.repos.review.load(TZ)).queue.cards;
    expect(due.map((c) => c.id)).toEqual([card.id]);
    const lapsed = unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Again, 1000));
    expect(lapsed).toMatchObject({ state: CardState.Relearning, lapses: 1 });
    expect(lapsed.dueAt - app.deps.clock.now()).toBeLessThanOrEqual(10 * MINUTE);
  });

  it('new cards per day are counted from the ReviewLog, across sessions', async () => {
    const app = await appWithWords('一', '二', '三');
    const fsrs = await scheduler();
    const settings = { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 2 };

    const first = await app.repos.review.load(TZ, settings);
    expect(first.queue.counts.new).toBe(2);
    for (const card of first.queue.cards) {
      unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Easy, 1000));
    }
    app.deps.clock.advance(MINUTE);
    await app.repos.review.finishSession();

    const later = await app.repos.review.load(TZ, settings);
    expect(later.session.startedAt).toBe(app.deps.clock.now()); // a new session
    expect(later.summary.reviews).toBe(0);
    expect(later.queue.counts.new).toBe(0); // limit already used today

    app.deps.clock.advance(DAY_MS); // next study day: the third word is offered
    expect((await app.repos.review.load(TZ, settings)).queue.counts.new).toBe(1);
  });

  it('starts a new session when the stored one belongs to a previous study day', async () => {
    const app = await appWithWords('你好');
    expect((await app.repos.review.load(TZ)).session.startedAt).toBe(T0);
    app.deps.clock.advance(DAY_MS);
    expect((await app.repos.review.load(TZ)).session.startedAt).toBe(T0 + DAY_MS);
  });
});

describe('ReviewRepository.load — the current item', () => {
  it('returns the first queued card together with its word', async () => {
    const app = await appWithWords('你好', '谢谢');
    const state = await app.repos.review.load(TZ);
    expect(state.current?.card).toEqual(state.queue.cards[0]);
    expect(state.current?.word.hanzi).toBe('你好');
    expect(state.current?.word.id).toBe(state.current?.card.wordId);
  });

  it('is undefined when nothing is due', async () => {
    const app = openApp();
    const state = await app.repos.review.load(TZ);
    expect(state.queue.cards).toEqual([]);
    expect(state.current).toBeUndefined();
  });

  it('never queues a card whose word is missing (inconsistent data)', async () => {
    const app = await appWithWords('你好');
    // An orphan card, older than the real one, so it would otherwise come first.
    await app.db.cards.add(makeCard(app.deps, 'no-such-word', 'recognition', { createdAt: 0 }));
    const state = await app.repos.review.load(TZ);
    expect(state.queue.counts.new).toBe(1);
    expect(state.current?.word.hanzi).toBe('你好');
  });
});

describe('ReviewRepository.peek — read-only overview for the home screen', () => {
  it('returns the same queue as load without starting a session', async () => {
    const app = await appWithWords('你好', '谢谢');
    const overview = await app.repos.review.peek(TZ);
    expect(overview.queue.counts).toEqual({ learning: 0, review: 0, new: 2 });
    expect(overview.sessionInProgress).toBe(false);
    expect(await app.repos.meta.get('session')).toBeUndefined();
  });

  it('reports a session in progress only once it has a rating today', async () => {
    const app = await appWithWords('你好', '谢谢');
    const state = await app.repos.review.load(TZ); // session started, no rating yet
    expect((await app.repos.review.peek(TZ)).sessionInProgress).toBe(false);

    const [card] = state.queue.cards;
    unwrap(await app.repos.review.rate(await scheduler(), card?.id ?? '', Grade.Easy, 1000));
    const overview = await app.repos.review.peek(TZ);
    expect(overview.sessionInProgress).toBe(true);
    expect(overview.queue.counts.new).toBe(1);

    app.deps.clock.advance(DAY_MS); // the stored session belongs to yesterday now
    expect((await app.repos.review.peek(TZ)).sessionInProgress).toBe(false);
  });
});

describe('ReviewRepository — production cards (M5)', () => {
  const withMeaning = (hanzi: string, meaning: string): ImportCandidate => ({
    ...candidate(hanzi),
    meaning,
    provided: { pinyin: false, meaning: true, tags: false },
  });

  async function appWithMeanings(...words: [string, string][]) {
    const app = openApp();
    unwrap(
      await app.repos.imports.commit(
        { kind: 'new', name: 'HSK 1' },
        words.map(([h, m]) => withMeaning(h, m)),
        { updateChanged: false },
      ),
    );
    return app;
  }

  const kindsOf = (state: { queue: { cards: readonly { kind: string }[] } }) =>
    state.queue.cards.map((c) => c.kind);

  it('a word is written only after it was seen, and never twice in one study day', async () => {
    const app = await appWithMeanings(['你好', 'hello']);
    const fsrs = await scheduler();

    // Day 1: only the recognition card (production waits until recognition leaves New).
    let state = await app.repos.review.load(TZ);
    expect(kindsOf(state)).toEqual(['recognition']);
    const recognition = state.queue.cards[0];
    if (!recognition) throw new Error('setup');
    unwrap(await app.repos.review.rate(fsrs, recognition.id, Grade.Easy, 1000)); // → Review

    // Recognition left New, but the word was already shown today: production waits.
    state = await app.repos.review.load(TZ);
    expect(state.queue.cards).toEqual([]);
    expect((await app.repos.review.peek(TZ)).queue.counts.new).toBe(0);

    // Day 2: production is offered as a new card, and recognition is not due yet.
    app.deps.clock.advance(DAY_MS);
    state = await app.repos.review.load(TZ);
    expect(kindsOf(state)).toEqual(['production']);
    expect(state.current?.word.hanzi).toBe('你好');
  });

  it('relearning the recognition card today also holds the production card', async () => {
    const app = await appWithMeanings(['你好', 'hello']);
    const fsrs = await scheduler();
    const [recognition] = (await app.repos.review.load(TZ)).queue.cards;
    if (!recognition) throw new Error('setup');
    const graduated = unwrap(await app.repos.review.rate(fsrs, recognition.id, Grade.Easy, 1000));

    // Later, on the day the recognition card is due again: it lapses (relearning).
    app.deps.clock.set(graduated.dueAt);
    let state = await app.repos.review.load(TZ);
    // Both siblings are studiable this day; the production card is new, recognition due.
    expect(kindsOf(state).sort()).toEqual(['production', 'recognition']);
    unwrap(await app.repos.review.rate(fsrs, recognition.id, Grade.Again, 1000));

    state = await app.repos.review.load(TZ);
    expect(kindsOf(state)).toEqual(['recognition']); // relearning; production held
  });

  it('a learning step that crosses the day cutoff is not held by its sibling', async () => {
    const app = await appWithMeanings(['你好', 'hello']);
    const fsrs = await scheduler();
    // 03:58 Madrid (cutoff 04:00): first look at the word, rated Good → Learning, due 04:08.
    app.deps.clock.set(Date.UTC(2026, 2, 3, 2, 58));
    const [recognition] = (await app.repos.review.load(TZ)).queue.cards;
    if (!recognition) throw new Error('setup');
    const learning = unwrap(await app.repos.review.rate(fsrs, recognition.id, Grade.Good, 1000));
    expect(learning.state).toBe(CardState.Learning);
    expect(learning.dueAt).toBe(Date.UTC(2026, 2, 3, 3, 8)); // 10-minute step

    // 04:01, a new study day: the production card is eligible now and is shown first.
    app.deps.clock.set(Date.UTC(2026, 2, 3, 3, 1));
    let state = await app.repos.review.load(TZ);
    expect(kindsOf(state)).toEqual(['production']);
    unwrap(await app.repos.review.rate(fsrs, state.queue.cards[0]?.id ?? '', Grade.Good, 1000));

    // When the recognition step is due, it is still shown that day.
    app.deps.clock.set(learning.dueAt);
    state = await app.repos.review.load(TZ);
    expect(state.queue.cards.map((c) => c.id)).toContain(recognition.id);
  });

  it('the new-card limit is shared by both kinds', async () => {
    const app = await appWithMeanings(['一', 'one'], ['二', 'two'], ['三', 'three']);
    const fsrs = await scheduler();
    const settings = { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 2 };

    // Day 1: two new recognition cards use the whole limit.
    for (const card of (await app.repos.review.load(TZ, settings)).queue.cards) {
      unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Easy, 1000));
    }
    // Day 2: two production cards are now eligible, plus the third recognition card;
    // still only two new cards in total.
    app.deps.clock.advance(DAY_MS);
    const state = await app.repos.review.load(TZ, settings);
    expect(state.queue.counts).toEqual({ learning: 0, review: 0, new: 2 });
    expect(kindsOf(state)).toContain('production');
  });

  it('skips production cards of words without a meaning or no longer drawable', async () => {
    const app = await appWithMeanings(['你好', ''], ['谢谢', 'thanks']);
    const fsrs = await scheduler();
    for (const card of (await app.repos.review.load(TZ)).queue.cards) {
      unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Easy, 1000));
    }
    const [deck] = await app.repos.decks.list();
    const xiexie = (await app.repos.words.listByDeck(deck?.id ?? '')).find(
      (w) => w.hanzi === '谢谢',
    );
    unwrap(await app.repos.words.update(xiexie?.id ?? '', { tags: ['sentence'] }));

    app.deps.clock.advance(DAY_MS);
    expect((await app.repos.review.load(TZ)).queue.cards).toEqual([]);
  });
});

describe('ReviewRepository — topic (some decks or all decks)', () => {
  /** Two decks: HSK 1 with 一 二 三, Food with 米 面. */
  async function appWithTwoDecks() {
    const app = openApp();
    const hsk = unwrap(
      await app.repos.imports.commit(
        { kind: 'new', name: 'HSK 1' },
        ['一', '二', '三'].map(candidate),
        {
          updateChanged: false,
        },
      ),
    );
    const food = unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'Food' }, ['米', '面'].map(candidate), {
        updateChanged: false,
      }),
    );
    return { ...app, hskId: hsk.deckId, foodId: food.deckId };
  }

  const hanziOf = async (app: Awaited<ReturnType<typeof appWithTwoDecks>>, ids: string[]) => {
    const words = await app.db.words.bulkGet(
      (await app.db.cards.bulkGet(ids)).map((c) => c?.wordId ?? ''),
    );
    return words.map((w) => w?.hanzi);
  };

  it('queues every deck by default and only the selected deck once a topic is chosen', async () => {
    const app = await appWithTwoDecks();
    const all = await app.repos.review.load(TZ);
    expect(all.topic).toEqual([]);
    expect(all.queue.counts.new).toBe(5);

    unwrap(await app.repos.topic.set([app.foodId]));
    const food = await app.repos.review.load(TZ);
    expect(food.topic.map((d) => d.name)).toEqual(['Food']);
    expect(
      (
        await hanziOf(
          app,
          food.queue.cards.map((c) => c.id),
        )
      ).sort(),
    ).toEqual(['米', '面'].sort());
    expect(food.current?.word.deckId).toBe(app.foodId);

    const overview = await app.repos.review.peek(TZ);
    expect(overview.topic.map((d) => d.id)).toEqual([app.foodId]);
    expect(overview.queue.counts).toEqual({ learning: 0, review: 0, new: 2 });
  });

  it('queues the words of every selected deck when the topic has several', async () => {
    const app = await appWithTwoDecks();
    const colours = unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'Colours' }, ['红'].map(candidate), {
        updateChanged: false,
      }),
    );
    unwrap(await app.repos.topic.set([app.foodId, colours.deckId]));

    const state = await app.repos.review.load(TZ);
    expect(state.topic.map((d) => d.name)).toEqual(['Food', 'Colours']);
    expect(
      (
        await hanziOf(
          app,
          state.queue.cards.map((c) => c.id),
        )
      ).sort(),
    ).toEqual(['米', '面', '红'].sort());
    expect((await app.repos.review.peek(TZ)).queue.counts.new).toBe(3);
  });

  it('keeps the new card limit global: switching topics does not unlock more new cards', async () => {
    const app = await appWithTwoDecks();
    const fsrs = await scheduler();
    const settings = { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 3 };

    unwrap(await app.repos.topic.set([app.hskId]));
    const hsk = await app.repos.review.load(TZ, settings);
    expect(hsk.queue.counts.new).toBe(3);
    for (const card of hsk.queue.cards.slice(0, 2)) {
      unwrap(await app.repos.review.rate(fsrs, card.id, Grade.Easy, 1000));
    }

    unwrap(await app.repos.topic.set([app.foodId]));
    expect((await app.repos.review.load(TZ, settings)).queue.counts.new).toBe(1); // 3 − 2 used
    expect((await app.repos.review.peek(TZ, settings)).queue.counts.new).toBe(1);
  });

  it('falls back to all decks when the selected deck was deleted (peek reads, load forgets)', async () => {
    const app = await appWithTwoDecks();
    unwrap(await app.repos.topic.set([app.foodId]));
    unwrap(await app.repos.decks.softDelete(app.foodId));

    const overview = await app.repos.review.peek(TZ);
    expect(overview.topic).toEqual([]);
    expect(overview.queue.counts.new).toBe(3); // HSK 1 only: Food's words are deleted
    expect(await app.repos.meta.get('topic')).toEqual({ deckIds: [app.foodId] }); // read-only

    const state = await app.repos.review.load(TZ);
    expect(state.topic).toEqual([]);
    expect(state.queue.counts.new).toBe(3);
    expect(await app.repos.meta.get('topic')).toBeUndefined();
  });
});

describe('ReviewRepository — logs of a duplicate card deactivated by a merge', () => {
  it('count once per word and kind for the new-card limit and the session summary', async () => {
    const app = await appWithWords('你好', '谢谢');
    const settings = { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 2 };
    const cards = await app.repos.cards.listActive();
    const nihao = (await app.db.words.toArray()).find((w) => w.hanzi === '你好');
    const mine = cards.find((c) => c.wordId === nihao?.id && c.kind === 'recognition');
    if (!mine) throw new Error('setup');

    // Both devices introduced 你好's recognition card today; the merge kept `mine` (reviewed
    // later) and deactivated the other device's copy, whose log stays.
    const theirs = makeCard(app.deps, mine.wordId, 'recognition', {
      id: 'theirs',
      deletedAt: T0,
    });
    await app.repos.review.load(TZ, settings); // starts the session at T0
    app.deps.clock.advance(MINUTE);
    const fsrs = await scheduler();
    unwrap(await app.repos.review.rate(fsrs, mine.id, Grade.Easy, 1000));
    await app.db.cards.add(theirs);
    await app.db.reviewLogs.add(
      makeReviewLog(app.deps, theirs, { id: 'their-log', reviewedAt: T0 + 30_000 }),
    );

    const state = await app.repos.review.load(TZ, settings);
    // One new card used, one left: 谢谢's recognition card is still offered.
    expect(state.queue.counts.new).toBe(1);
    expect(state.summary).toMatchObject({ reviews: 2, cards: 1, newCards: 1 });
  });
});

describe('ReviewRepository — stored study settings (SPEC §5 "Settings")', () => {
  type App = ReturnType<typeof openApp>;

  const input = (overrides: Partial<SettingsInput> = {}): SettingsInput => ({
    ...settingsToInput(DEFAULT_SETTINGS),
    ...overrides,
  });

  /** Puts the recognition cards of the given words (all words by default) in Review state. */
  async function toReview(app: App, dueAt: number, hanzi?: readonly string[]) {
    const words = await app.db.words.toArray();
    const wordIds = new Set(
      words.filter((w) => hanzi === undefined || hanzi.includes(w.hanzi)).map((w) => w.id),
    );
    const cards = (await app.repos.cards.listActive())
      .filter((c) => c.kind === 'recognition' && wordIds.has(c.wordId))
      .map((c) => ({
        ...c,
        state: CardState.Review,
        dueAt,
        lastReviewAt: dueAt - 10 * DAY_MS,
        stability: 10,
        difficulty: 5,
        scheduledDays: 10,
        reps: 3,
      }));
    await app.db.cards.bulkPut(cards);
    return cards;
  }

  it('nothing stored: the default limits apply (20 new cards)', async () => {
    // SPEC §5 Settings: "Nothing stored = all defaults".
    const hanzi = Array.from({ length: 21 }, (_, i) => String.fromCodePoint(0x4e00 + i * 3));
    const app = await appWithWords(...hanzi);
    expect((await app.repos.review.load(TZ)).queue.counts.new).toBe(20);
    expect((await app.repos.review.peek(TZ)).queue.counts.new).toBe(20);
  });

  it('load and peek apply the stored new cards per day', async () => {
    // SPEC §5 Settings: "Changes apply from the next queue load".
    const app = await appWithWords('一', '二', '三');
    unwrap(await app.repos.settings.save(input({ newPerDay: 1 })));
    expect((await app.repos.review.peek(TZ)).queue.counts.new).toBe(1);
    expect((await app.repos.review.load(TZ)).queue.counts.new).toBe(1);

    unwrap(await app.repos.settings.save(input({ newPerDay: 0 })));
    expect((await app.repos.review.load(TZ)).queue.counts.new).toBe(0);
  });

  it('load and peek apply the stored maximum reviews per day', async () => {
    // SPEC §5 Settings: cap on Review-state cards per study day; the message's N is the limit.
    const app = await appWithWords('一', '二', '三');
    await toReview(app, T0 - DAY_MS);
    unwrap(await app.repos.settings.save(input({ maxReviewsPerDay: 2 })));

    const state = await app.repos.review.load(TZ);
    expect(state.queue.counts.review).toBe(2);
    expect(state.queue.reviewLimitReached).toBe(2);
    const overview = await app.repos.review.peek(TZ);
    expect(overview.queue.counts.review).toBe(2);
    expect(overview.queue.reviewLimitReached).toBe(2);

    unwrap(await app.repos.settings.save(input({ maxReviewsPerDay: 0 })));
    const none = await app.repos.review.load(TZ);
    expect(none.queue.counts.review).toBe(0);
    expect(none.queue.reviewLimitReached).toBe(0);
  });

  it('counts the reviews done today across all decks, not only the topic', async () => {
    // SPEC §5 Settings: "across all decks (like the new-card limit)".
    const app = openApp();
    const hsk = unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'HSK 1' }, [candidate('一')], {
        updateChanged: false,
      }),
    );
    const food = unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'Food' }, [candidate('米')], {
        updateChanged: false,
      }),
    );
    const [yi] = await toReview(app, T0 + 30 * DAY_MS, ['一']); // reviewed today, not due again
    await toReview(app, T0 - DAY_MS, ['米']);
    if (!yi) throw new Error('setup');
    await app.db.reviewLogs.add(
      makeReviewLog(app.deps, { ...yi, dueAt: T0 - DAY_MS }, { reviewedAt: T0 - MINUTE }),
    );
    unwrap(await app.repos.settings.save(input({ maxReviewsPerDay: 1 })));

    unwrap(await app.repos.topic.set([food.deckId]));
    const state = await app.repos.review.load(TZ);
    expect(state.queue.counts.review).toBe(0);
    expect(state.queue.reviewLimitReached).toBe(1);
    expect((await app.repos.review.peek(TZ)).queue.reviewLimitReached).toBe(1);
    expect(hsk.deckId).not.toBe(food.deckId);
  });

  it('counts an inactive duplicate (deactivated by a merge) once with its active card', async () => {
    // SPEC §5 Settings: counts per word and kind (`cardGroupKey`).
    const app = await appWithWords('一', '二', '三', '四');
    const [yi] = await toReview(app, T0 + 30 * DAY_MS, ['一']);
    await toReview(app, T0 - DAY_MS, ['二', '三', '四']);
    if (!yi) throw new Error('setup');
    const theirs = makeCard(app.deps, yi.wordId, 'recognition', {
      id: 'theirs',
      state: CardState.Review,
      deletedAt: T0,
    });
    await app.db.cards.add(theirs);
    await app.db.reviewLogs.bulkAdd([
      makeReviewLog(app.deps, { ...yi, dueAt: T0 - DAY_MS }, { reviewedAt: T0 - 2 * MINUTE }),
      makeReviewLog(app.deps, theirs, { id: 'their-log', reviewedAt: T0 - MINUTE }),
    ]);
    unwrap(await app.repos.settings.save(input({ maxReviewsPerDay: 3 })));

    const state = await app.repos.review.load(TZ);
    expect(state.queue.counts.review).toBe(2); // 3 − 1 done
    expect(state.queue.reviewLimitReached).toBe(3);
  });

  it('learning and new cards are not held back by the review limit', async () => {
    // SPEC §5 Settings: "learning, relearning and new cards are not affected".
    const app = await appWithWords('一', '二');
    await toReview(app, T0 - DAY_MS, ['一']);
    unwrap(await app.repos.settings.save(input({ maxReviewsPerDay: 0 })));
    const state = await app.repos.review.load(TZ);
    expect(state.queue.counts).toEqual({ learning: 0, review: 0, new: 1 });
    expect(state.current?.word.hanzi).toBe('二');
  });

  it('the stored cutoff hour moves the study day at once (browser time zone)', async () => {
    // SPEC §5 Settings: "A new cutoff hour moves the current study day immediately"; the time zone
    // is always the browser's (passed as defaultTimeZone).
    const app = await appWithWords('你好');
    expect((await app.repos.review.load(TZ)).day).toMatchObject({
      key: '2026-03-02',
      start: Date.UTC(2026, 2, 2, 3), // 04:00 Madrid
    });

    // 10:00 Madrid with an 11:00 cutoff: still the study day of 1 March.
    unwrap(await app.repos.settings.save(input({ cutoffHour: 11 })));
    expect((await app.repos.review.load(TZ)).day).toMatchObject({
      key: '2026-03-01',
      start: Date.UTC(2026, 2, 1, 10),
      end: Date.UTC(2026, 2, 2, 10),
    });

    // Same cutoff, another browser time zone: 17:00 in Shanghai.
    unwrap(await app.repos.settings.save(input({ cutoffHour: 0 })));
    expect((await app.repos.review.load('Asia/Shanghai')).day).toMatchObject({
      key: '2026-03-02',
      start: Date.UTC(2026, 2, 1, 16),
    });
  });

  it('a session that no longer started within the new study day ends', async () => {
    // SPEC §5 Settings: "a review session that no longer started within the new study day ends,
    // as on any day change".
    const app = await appWithWords('你好', '谢谢');
    const [card] = (await app.repos.review.load(TZ)).queue.cards; // session starts at 10:00
    unwrap(await app.repos.review.rate(await scheduler(), card?.id ?? '', Grade.Easy, 1000));
    app.deps.clock.advance(2 * 60 * MINUTE); // 12:00 Madrid
    expect((await app.repos.review.peek(TZ)).sessionInProgress).toBe(true);

    unwrap(await app.repos.settings.save(input({ cutoffHour: 11 }))); // today starts at 11:00
    expect((await app.repos.review.peek(TZ)).sessionInProgress).toBe(false);
    const state = await app.repos.review.load(TZ);
    expect(state.session.startedAt).toBe(T0 + 2 * 60 * MINUTE);
    expect(state.summary.reviews).toBe(0);
  });

  it('no longer reads the legacy daySettings key', async () => {
    // SPEC §5 Settings: "The legacy `daySettings` meta key ... is no longer read".
    const app = await appWithWords('你好');
    await app.repos.meta.set('daySettings', { timeZone: 'Asia/Shanghai', cutoffHour: 0 });
    expect((await app.repos.review.load(TZ)).day).toMatchObject({
      key: '2026-03-02',
      start: Date.UTC(2026, 2, 2, 3), // default cutoff 04:00, Madrid
    });
  });
});

describe('ReviewRepository.peek — reviewed today (SPEC §5 "Statistics")', () => {
  it('counts the cards and ratings of the study day across all decks, whatever the topic', async () => {
    const app = openApp();
    unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'HSK 1' }, [candidate('一')], {
        updateChanged: false,
      }),
    );
    const food = unwrap(
      await app.repos.imports.commit({ kind: 'new', name: 'Food' }, [candidate('米')], {
        updateChanged: false,
      }),
    );
    const s = await scheduler();
    const cards = await app.repos.cards.listActive();
    const recognition = cards.filter((c) => c.kind === 'recognition');
    expect(recognition).toHaveLength(2);
    for (const card of recognition) unwrap(await app.repos.review.rate(s, card.id, Grade.Again, 1));
    const [first] = recognition;
    unwrap(await app.repos.review.rate(s, first?.id ?? '', Grade.Good, 1));

    unwrap(await app.repos.topic.set([food.deckId]));
    expect((await app.repos.review.peek(TZ)).reviewedToday).toEqual({ cards: 2, ratings: 3 });

    app.deps.clock.advance(DAY_MS); // a new study day
    expect((await app.repos.review.peek(TZ)).reviewedToday).toEqual({ cards: 0, ratings: 0 });
  });

  it('counts an inactive duplicate (deactivated by a merge) once with its active card', async () => {
    const app = await appWithWords('一');
    const [mine] = (await app.repos.cards.listActive()).filter((c) => c.kind === 'recognition');
    if (!mine) throw new Error('setup');
    const theirs = makeCard(app.deps, mine.wordId, 'recognition', { id: 'theirs', deletedAt: T0 });
    await app.db.cards.add(theirs);
    await app.db.reviewLogs.bulkAdd([
      makeReviewLog(app.deps, mine, { reviewedAt: T0 - MINUTE }),
      makeReviewLog(app.deps, theirs, { id: 'their-log', reviewedAt: T0 - 2 * MINUTE }),
    ]);
    expect((await app.repos.review.peek(TZ)).reviewedToday).toEqual({ cards: 1, ratings: 2 });
  });
});

describe('ReviewRepository — pending rating (SPEC §5 "Review session")', () => {
  type App = Awaited<ReturnType<typeof appWithWords>>;

  async function recognitionCards(app: App) {
    const words = new Map((await app.db.words.toArray()).map((w) => [w.id, w.hanzi]));
    return (await app.repos.cards.listActive())
      .filter((c) => c.kind === 'recognition')
      .sort((a, b) => (words.get(a.wordId) ?? '').localeCompare(words.get(b.wordId) ?? ''));
  }

  function present(card: Card | undefined): Card {
    if (!card) throw new Error('setup');
    return card;
  }

  /** Puts cards in Review state, due yesterday, and returns them as stored. */
  async function dueReviews(app: App, cards: readonly Card[]) {
    await app.db.cards.bulkPut(
      cards.map((c) => ({
        ...c,
        state: CardState.Review,
        dueAt: T0 - DAY_MS,
        lastReviewAt: T0 - 11 * DAY_MS,
        stability: 10,
        stabilityFast: 10,
        difficulty: 5,
        scheduledDays: 10,
        reps: 3,
      })),
    );
    return Promise.all(cards.map(async (c) => present(await app.db.cards.get(c.id))));
  }

  it('prepare writes nothing; commit saves the card and the log computed at the tap', async () => {
    const app = await appWithWords('你好');
    const card = present((await recognitionCards(app))[0]);
    const pending = unwrap(
      await app.repos.review.prepare(await scheduler(), card, Grade.Good, 1500),
    );
    expect(await app.db.reviewLogs.count()).toBe(0);
    expect(await app.db.cards.get(card.id)).toEqual(card);

    app.deps.clock.advance(4 * 1000); // the undo window passes
    unwrap(await app.repos.review.commit(pending));
    const [log] = await app.db.reviewLogs.toArray();
    expect(log).toEqual(pending.log);
    expect(log?.reviewedAt).toBe(T0); // the moment of the tap, not of the save
    expect(log?.durationMs).toBe(1500);
    expect(await app.db.cards.get(card.id)).toEqual(pending.card);
  });

  it('a discarded rating (Undo) leaves no trace, and the next rating gets a new log id', async () => {
    const app = await appWithWords('你好');
    const card = present((await recognitionCards(app))[0]);
    const s = await scheduler();
    const undone = unwrap(await app.repos.review.prepare(s, card, Grade.Again, 1));
    const again = unwrap(await app.repos.review.prepare(s, card, Grade.Good, 1));
    expect(await app.db.reviewLogs.count()).toBe(0);
    expect(again.log.id).not.toBe(undone.log.id);
    unwrap(await app.repos.review.commit(again));
    expect((await app.db.reviewLogs.toArray()).map((l) => l.id)).toEqual([again.log.id]);
  });

  it('commit refuses a card that changed since it was rated (stale) and writes nothing', async () => {
    const app = await appWithWords('你好');
    const card = present((await recognitionCards(app))[0]);
    const pending = unwrap(await app.repos.review.prepare(await scheduler(), card, Grade.Good, 1));
    await app.db.cards.update(card.id, { updatedAt: T0 + 1 }); // e.g. another tab
    expect(await app.repos.review.commit(pending)).toEqual({
      ok: false,
      error: { kind: 'stale', id: card.id },
    });
    expect(await app.db.reviewLogs.count()).toBe(0);

    await app.db.cards.update(card.id, { deletedAt: T0 + 2 });
    expect(await app.repos.review.commit(pending)).toMatchObject({
      ok: false,
      error: { kind: 'not-found' },
    });
  });

  it('prepare refuses a card that changed since it was shown (stale) and rates nothing', async () => {
    const app = await appWithWords('你好');
    const shown = present((await recognitionCards(app))[0]);
    await app.db.cards.update(shown.id, { updatedAt: T0 + 1 }); // rated in another tab meanwhile
    expect(await app.repos.review.prepare(await scheduler(), shown, Grade.Good, 1)).toEqual({
      ok: false,
      error: { kind: 'stale', id: shown.id },
    });
  });

  it('prepare reports a missing card and a scheduler failure', async () => {
    const app = await appWithWords('你好');
    const card = present((await recognitionCards(app))[0]);
    expect(
      await app.repos.review.prepare(await scheduler(), { ...card, id: 'nope' }, Grade.Good, 1),
    ).toEqual({
      ok: false,
      error: { kind: 'not-found', id: 'nope' },
    });
    const failing: Scheduler = { review: () => err({ kind: 'invalid-card', message: 'boom' }) };
    expect(await app.repos.review.prepare(failing, card, Grade.Good, 1)).toMatchObject({
      ok: false,
      error: { kind: 'scheduler' },
    });
  });

  it('the queue sees the card in its rated state: Again comes back after its 1-minute step', async () => {
    const app = await appWithWords('一', '二');
    const yi = present((await recognitionCards(app))[0]);
    const pending = unwrap(await app.repos.review.prepare(await scheduler(), yi, Grade.Again, 1));
    const now = await app.repos.review.load(TZ, undefined, { pending });
    expect(now.queue.cards.map((c) => c.id)).not.toContain(yi.id);
    expect(now.current?.word.hanzi).toBe('二');

    app.deps.clock.advance(MINUTE + 1);
    const later = await app.repos.review.load(TZ, undefined, { pending });
    expect(later.current?.card.id).toBe(yi.id); // a learning card due now comes first
    expect(later.current?.card.state).toBe(CardState.Learning);
  });

  it('the pending log counts for the new-card limit', async () => {
    const app = await appWithWords('一', '二');
    unwrap(await app.repos.settings.save({ ...settingsToInput(DEFAULT_SETTINGS), newPerDay: 1 }));
    const yi = present((await recognitionCards(app))[0]);
    const pending = unwrap(await app.repos.review.prepare(await scheduler(), yi, Grade.Easy, 1));
    expect((await app.repos.review.load(TZ)).queue.counts.new).toBe(1);
    expect((await app.repos.review.load(TZ, undefined, { pending })).queue.counts.new).toBe(0);
  });

  it('the pending log counts for the review limit', async () => {
    const app = await appWithWords('一', '二');
    const [yi, er] = await dueReviews(app, await recognitionCards(app));
    unwrap(
      await app.repos.settings.save({ ...settingsToInput(DEFAULT_SETTINGS), maxReviewsPerDay: 1 }),
    );
    const pending = unwrap(
      await app.repos.review.prepare(await scheduler(), present(yi), Grade.Good, 1),
    );
    const state = await app.repos.review.load(TZ, undefined, { pending });
    expect(state.queue.cards.map((c) => c.id)).not.toContain(present(er).id);
    expect(state.queue.reviewLimitReached).toBe(1);
  });

  it('the pending log counts for the sibling rule', async () => {
    const app = await appWithWords('你好');
    // A production card is queued only for a word with a meaning (canProduce).
    await app.db.words.toCollection().modify({ meaning: 'hello' });
    const cards = await dueReviews(app, await app.repos.cards.listActive());
    const recognition = present(cards.find((c) => c.kind === 'recognition'));
    const production = present(cards.find((c) => c.kind === 'production'));
    const before = await app.repos.review.load(TZ);
    expect(before.queue.cards.map((c) => c.id)).toContain(production.id);
    const pending = unwrap(
      await app.repos.review.prepare(await scheduler(), recognition, Grade.Good, 1),
    );
    const state = await app.repos.review.load(TZ, undefined, { pending });
    expect(state.queue.cards.map((c) => c.id)).not.toContain(production.id);
  });

  it('the pending log counts in the session summary and the statistics', async () => {
    const app = await appWithWords('一');
    const yi = present((await recognitionCards(app))[0]);
    await app.repos.review.load(TZ); // starts the session
    const pending = unwrap(await app.repos.review.prepare(await scheduler(), yi, Grade.Good, 2000));
    const state = await app.repos.review.load(TZ, undefined, { pending });
    expect(state.summary).toMatchObject({ reviews: 1, cards: 1, newCards: 1, totalMs: 2000 });
    const overview = await app.repos.review.peek(TZ, undefined, { pending });
    expect(overview.reviewedToday).toEqual({ cards: 1, ratings: 1 });
    expect(overview.sessionInProgress).toBe(true);
    expect((await app.repos.review.peek(TZ)).reviewedToday).toEqual({ cards: 0, ratings: 0 });
  });

  it('preferCardId shows an undone card first when it is in the queue', async () => {
    const app = await appWithWords('一', '二');
    const er = present((await recognitionCards(app))[1]);
    const state = await app.repos.review.load(TZ, undefined, { preferCardId: er.id });
    expect(state.current?.card.id).toBe(er.id);
    expect(state.queue.cards).toHaveLength(2);
    const missing = await app.repos.review.load(TZ, undefined, { preferCardId: 'nope' });
    expect(missing.current?.word.hanzi).toBe('一');
  });
});
