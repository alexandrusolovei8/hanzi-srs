// Property tests of the merge (SPEC §5 "Merge"): idempotent, commutative, associative.
//
// CI runs a moderate number of cases with a fixed seed, so a failure is reproducible; fast-check's
// error message prints the seed, the path and the shrunk (minimal) counterexample. Override with
// FC_RUNS / FC_SEED, e.g. `FC_RUNS=10000 npx vitest run src/domain/merge.property.test.ts`.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cardGroupKey, CardState, type Card, type CardKind, type ReviewLog } from './card.ts';
import type { Deck } from './deck.ts';
import { isDeleted } from './entity.ts';
import { cardGroupWinners, conflictingLogIds, mergeData, type SyncData } from './merge.ts';
import type { Word } from './word.ts';

const env = import.meta.env as Record<string, string | undefined>;
const RUNS = Number(env.FC_RUNS ?? 500);
const SEED = Number(env.FC_SEED ?? 20_261_130);
const PARAMS: fc.Parameters<unknown> = { numRuns: RUNS, seed: SEED };
/** Simulated time can be slow with many runs; the default 5 s is not about correctness here. */
const TIMEOUT = Math.max(30_000, RUNS * 20);

const T0 = Date.UTC(2026, 10, 1);
const HANZI = ['一', '二', '三', '四'];

const merge = (a: SyncData, b: SyncData) => mergeData(a, b).data;

/** Same rows in the canonical order mergeData returns (sorted by id). */
function sorted(data: SyncData): SyncData {
  const byId = <T extends { id: string }>(rows: readonly T[]) =>
    [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    decks: byId(data.decks),
    words: byId(data.words),
    cards: byId(data.cards),
    reviewLogs: byId(data.reviewLogs),
  };
}

/** Invariants the app relies on after any merge. */
function expectValid(data: SyncData) {
  const words = new Map(data.words.map((w) => [w.id, w]));
  const decks = new Map(data.decks.map((d) => [d.id, d]));
  const active = data.cards.filter((c) => !isDeleted(c));
  // One active card per word and kind, and only for active words.
  expect(new Set(active.map(cardGroupKey)).size).toBe(active.length);
  for (const card of active)
    expect(isDeleted(words.get(card.wordId) ?? { ...card, deletedAt: 0 })).toBe(false);
  // One active word per deck + hanzi, and none in a deleted deck.
  const activeWords = data.words.filter((w) => !isDeleted(w));
  expect(new Set(activeWords.map((w) => `${w.deckId}/${w.hanzi}`)).size).toBe(activeWords.length);
  for (const word of activeWords) expect(decks.get(word.deckId)?.deletedAt).toBeUndefined();
}

// ---------------------------------------------------------------------------------------------
// 1. Devices simulated from a common ancestor. The operations mirror the repositories: import
//    (with restore of a deleted match), edit, delete word, delete/rename deck, review, startup
//    card generation, and merging another device's data (followed by card generation, as the app
//    does). Clocks advance by 0–3 ms most of the time, so same-millisecond ties are common.
// ---------------------------------------------------------------------------------------------

class Device {
  decks = new Map<string, Deck>();
  words = new Map<string, Word>();
  cards = new Map<string, Card>();
  logs = new Map<string, ReviewLog>();
  private seq = 0;
  readonly name: string;
  now: number;
  /** Before M5: new words get a recognition card only. */
  readonly legacy: boolean;

  constructor(name: string, now: number, legacy = false) {
    this.name = name;
    this.now = now;
    this.legacy = legacy;
  }

  private id(kind: string) {
    return `${this.name}-${kind}${String(++this.seq)}`;
  }

  data(): SyncData {
    return sorted({
      decks: [...this.decks.values()],
      words: [...this.words.values()],
      cards: [...this.cards.values()],
      reviewLogs: [...this.logs.values()],
    });
  }

  load(data: SyncData) {
    this.decks = new Map(data.decks.map((r) => [r.id, r]));
    this.words = new Map(data.words.map((r) => [r.id, r]));
    this.cards = new Map(data.cards.map((r) => [r.id, r]));
    this.logs = new Map(data.reviewLogs.map((r) => [r.id, r]));
  }

  private activeDecks() {
    return [...this.decks.values()].filter((d) => !isDeleted(d));
  }
  private activeWords() {
    return [...this.words.values()].filter((w) => !isDeleted(w));
  }
  private pick<T>(list: readonly T[], n: number): T | undefined {
    return list.length === 0 ? undefined : list[n % list.length];
  }

  addDeck() {
    const id = this.id('d');
    this.decks.set(id, { id, name: id, createdAt: this.now, updatedAt: this.now });
  }

  renameDeck(n: number, name: string) {
    const deck = this.pick(this.activeDecks(), n);
    if (deck) this.decks.set(deck.id, { ...deck, name, updatedAt: this.now });
  }

  deleteDeck(n: number) {
    const deck = this.pick(this.activeDecks(), n);
    if (!deck) return;
    const del = { deletedAt: this.now, updatedAt: this.now };
    this.decks.set(deck.id, { ...deck, ...del });
    for (const word of this.activeWords().filter((w) => w.deckId === deck.id)) {
      this.deleteWordCascade(word);
    }
  }

  /** WordRepository.add: duplicate → nothing; deleted match → restore it and one card per kind. */
  addWord(n: number, hanzi: string, meaning: string) {
    const deck = this.pick(this.activeDecks(), n);
    if (!deck) return;
    const matches = [...this.words.values()].filter(
      (w) => w.deckId === deck.id && w.hanzi === hanzi,
    );
    if (matches.some((w) => !isDeleted(w))) return;
    const deleted = matches.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (deleted) {
      const { deletedAt, ...rest } = deleted;
      this.words.set(deleted.id, { ...rest, meaning, updatedAt: this.now });
      const cards = [...this.cards.values()].filter((c) => c.wordId === deleted.id);
      const winners = cardGroupWinners(cards);
      for (const card of cards.filter((c) => isDeleted(c) && winners.has(c.id))) {
        const { deletedAt: _, ...active } = card;
        this.cards.set(card.id, { ...active, updatedAt: this.now });
      }
    } else {
      const id = this.id('w');
      this.words.set(id, {
        id,
        deckId: deck.id,
        hanzi,
        pinyin: '',
        meaning,
        meaningSource: 'user',
        tags: [],
        createdAt: this.now,
        updatedAt: this.now,
      });
    }
    this.generateMissing();
  }

  editWord(n: number, meaning: string) {
    const word = this.pick(this.activeWords(), n);
    if (word) this.words.set(word.id, { ...word, meaning, updatedAt: this.now });
  }

  deleteWord(n: number) {
    const word = this.pick(this.activeWords(), n);
    if (word) this.deleteWordCascade(word);
  }

  private deleteWordCascade(word: Word) {
    this.words.set(word.id, { ...word, deletedAt: this.now, updatedAt: this.now });
    for (const card of this.cards.values()) {
      if (card.wordId === word.id && !isDeleted(card)) {
        this.cards.set(card.id, { ...card, deletedAt: this.now, updatedAt: this.now });
      }
    }
  }

  /** A rating: new FSRS state + an append-only log with the pre-review snapshot. */
  review(n: number, rating: 1 | 2 | 3 | 4) {
    const words = new Set(this.activeWords().map((w) => w.id));
    const card = this.pick(
      [...this.cards.values()].filter((c) => !isDeleted(c) && words.has(c.wordId)),
      n,
    );
    if (!card) return;
    const {
      id: _id,
      createdAt: _c,
      updatedAt: _u,
      wordId: _w,
      kind: _k,
      reps: _r,
      lapses: _l,
      deletedAt: _d,
      ...fsrs
    } = card;
    const logId = this.id('l');
    this.logs.set(logId, {
      id: logId,
      cardId: card.id,
      rating,
      reviewedAt: this.now,
      durationMs: 1000 * rating,
      fsrs,
      createdAt: this.now,
      updatedAt: this.now,
    });
    this.cards.set(card.id, {
      ...card,
      lastReviewAt: this.now,
      dueAt: this.now + rating * 60_000,
      stability: card.stability + rating,
      difficulty: 5 - rating,
      reps: card.reps + 1,
      lapses: card.lapses + (rating === 1 ? 1 : 0),
      state: rating === 1 ? CardState.Relearning : CardState.Review,
      updatedAt: this.now,
    });
  }

  /** generateMissingCards: a card per kind for active words that have none (deleted ones count). */
  generateMissing() {
    const kinds: CardKind[] = this.legacy ? ['recognition'] : ['recognition', 'production'];
    const existing = new Set([...this.cards.values()].map(cardGroupKey));
    for (const word of this.activeWords()) {
      for (const kind of kinds) {
        if (existing.has(cardGroupKey({ wordId: word.id, kind }))) continue;
        const id = this.id('c');
        this.cards.set(id, {
          id,
          wordId: word.id,
          kind,
          dueAt: this.now,
          stability: 0,
          stabilityFast: 0,
          difficulty: 0,
          scheduledDays: 0,
          learningStep: 0,
          reps: 0,
          lapses: 0,
          state: CardState.New,
          createdAt: this.now,
          updatedAt: this.now,
        });
      }
    }
  }

  /** "Merge backup": merge another device's export, then generate missing cards. */
  mergeFrom(other: SyncData) {
    this.load(merge(this.data(), other));
    this.generateMissing();
  }
}

const dtArb = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 3 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1_000, max: 86_400_000 }) },
);
const meaningArb = fc.constantFrom('a', 'b', 'c');

type Op =
  | { readonly op: 'addDeck' }
  | { readonly op: 'renameDeck'; readonly n: number; readonly name: string }
  | { readonly op: 'deleteDeck'; readonly n: number }
  | { readonly op: 'addWord'; readonly n: number; readonly hanzi: string; readonly meaning: string }
  | { readonly op: 'editWord'; readonly n: number; readonly meaning: string }
  | { readonly op: 'deleteWord'; readonly n: number }
  | { readonly op: 'review'; readonly n: number; readonly rating: 1 | 2 | 3 | 4 }
  | { readonly op: 'merge'; readonly from: number };

const n = fc.nat({ max: 20 });
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 1, arbitrary: fc.constant({ op: 'addDeck' } as const) },
  {
    weight: 1,
    arbitrary: fc.record({ op: fc.constant('renameDeck' as const), n, name: meaningArb }),
  },
  { weight: 1, arbitrary: fc.record({ op: fc.constant('deleteDeck' as const), n }) },
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant('addWord' as const),
      n,
      hanzi: fc.constantFrom(...HANZI),
      meaning: meaningArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ op: fc.constant('editWord' as const), n, meaning: meaningArb }),
  },
  { weight: 2, arbitrary: fc.record({ op: fc.constant('deleteWord' as const), n }) },
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant('review' as const),
      n,
      rating: fc.constantFrom(1 as const, 2 as const, 3 as const, 4 as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ op: fc.constant('merge' as const), from: fc.nat({ max: 2 }) }),
  },
);

function apply(device: Device, op: Op, others: readonly Device[]) {
  switch (op.op) {
    case 'addDeck':
      device.addDeck();
      return;
    case 'renameDeck':
      device.renameDeck(op.n, op.name);
      return;
    case 'deleteDeck':
      device.deleteDeck(op.n);
      return;
    case 'addWord':
      device.addWord(op.n, op.hanzi, op.meaning);
      return;
    case 'editWord':
      device.editWord(op.n, op.meaning);
      return;
    case 'deleteWord':
      device.deleteWord(op.n);
      return;
    case 'review':
      device.review(op.n, op.rating);
      return;
    case 'merge': {
      const other = others[op.from % others.length];
      if (other && other !== device) device.mergeFrom(other.data());
    }
  }
}

const stepArb = fc.record({ device: fc.nat({ max: 2 }), dt: dtArb, op: opArb });

/**
 * The ancestor is made on one device before M5 (recognition cards only); three devices copy it,
 * update to M5 (each generates its own production cards → duplicates) and diverge, sometimes
 * merging each other's data on the way.
 */
const devicesArb = fc
  .record({
    ancestor: fc.array(fc.record({ dt: dtArb, op: opArb }), { maxLength: 12 }),
    steps: fc.array(stepArb, { maxLength: 40 }),
  })
  .map(({ ancestor, steps }) => {
    const origin = new Device('o', T0, true);
    origin.addDeck();
    for (const { dt, op } of ancestor) {
      origin.now += dt;
      if (op.op !== 'merge') apply(origin, op, []);
    }
    const devices = ['a', 'b', 'c'].map((name) => {
      const d = new Device(name, origin.now);
      d.load(origin.data());
      d.generateMissing();
      return d;
    });
    for (const { device, dt, op } of steps) {
      const d = devices[device] as Device;
      d.now += dt;
      apply(d, op, devices);
    }
    return devices.map((d) => d.data()) as [SyncData, SyncData, SyncData];
  });

// ---------------------------------------------------------------------------------------------
// 2. Independent random valid states. A fixed universe of ids, each with fixed immutable fields
//    (deck of a word, word and kind of a card, card of a log): the same id is the same entity on
//    every device, as with UUIDs. Each state picks a subset with random mutable fields and
//    timestamps from a small range (many ties), closes the references, and is made valid by the
//    app's rules — normalizing it with mergeData(s, s), the same normalization the app applies.
// ---------------------------------------------------------------------------------------------

const DECK_IDS = ['d1', 'd2'];
const WORDS = [
  { id: 'w1', deckId: 'd1', hanzi: '一' },
  { id: 'w2', deckId: 'd1', hanzi: '一' }, // same deck + hanzi as w1: a duplicate pair
  { id: 'w3', deckId: 'd1', hanzi: '二' },
  { id: 'w4', deckId: 'd2', hanzi: '一' },
];
const CARDS = WORDS.flatMap((w, i) => [
  { id: `c${String(i)}r`, wordId: w.id, kind: 'recognition' as const },
  { id: `c${String(i)}p`, wordId: w.id, kind: 'production' as const },
  { id: `c${String(i)}q`, wordId: w.id, kind: 'production' as const }, // a duplicate card
]);
const LOG_IDS = CARDS.slice(0, 6).flatMap((c) => [`${c.id}-l1`, `${c.id}-l2`]);

const timeArb = fc.integer({ min: 0, max: 4 }).map((t) => T0 + t);
const maybeDeleted = fc.boolean();

const stateArb: fc.Arbitrary<SyncData> = fc
  .record({
    decks: fc
      .subarray(DECK_IDS)
      .chain((ids) =>
        fc.tuple(
          ...ids.map((id) =>
            fc.record({ id: fc.constant(id), name: meaningArb, t: timeArb, del: maybeDeleted }),
          ),
        ),
      ),
    words: fc
      .subarray(WORDS)
      .chain((ws) =>
        fc.tuple(
          ...ws.map((w) =>
            fc.record({ w: fc.constant(w), meaning: meaningArb, t: timeArb, del: maybeDeleted }),
          ),
        ),
      ),
    cards: fc.subarray(CARDS).chain((cs) =>
      fc.tuple(
        ...cs.map((c) =>
          fc.record({
            c: fc.constant(c),
            reps: fc.integer({ min: 0, max: 2 }),
            last: fc.option(timeArb, { nil: undefined }),
            stability: fc.integer({ min: 0, max: 3 }),
            // Copies of a card may disagree on createdAt (damaged or hand-edited data).
            created: fc.integer({ min: 0, max: 2 }),
            t: timeArb,
            del: maybeDeleted,
          }),
        ),
      ),
    ),
    logs: fc
      .subarray(LOG_IDS)
      .chain((ls) =>
        fc.tuple(
          ...ls.map((id) =>
            fc.record({ id: fc.constant(id), rating: fc.constantFrom(1 as const, 3 as const) }),
          ),
        ),
      ),
  })
  .map(({ decks, words, cards, logs }): SyncData => {
    const stamp = (t: number, del: boolean) => ({
      createdAt: T0,
      updatedAt: t,
      ...(del ? { deletedAt: t } : {}),
    });
    const cardRows: Card[] = cards.map(({ c, reps, last, stability, created, t, del }) => ({
      ...c,
      ...stamp(Math.max(t, last ?? t), del),
      createdAt: T0 - created,
      dueAt: T0 + 100,
      ...(last === undefined ? {} : { lastReviewAt: last }),
      stability,
      stabilityFast: 0,
      difficulty: 1,
      scheduledDays: 0,
      learningStep: 0,
      reps: last === undefined ? 0 : reps + 1,
      lapses: 0,
      state: last === undefined ? CardState.New : CardState.Review,
    }));
    // Every log of a card has the same content on every device (append-only).
    const logRows: ReviewLog[] = logs.map(({ id }) => {
      const cardId = id.split('-')[0] ?? '';
      const at = T0 + (id.endsWith('l1') ? 1 : 2);
      return {
        id,
        cardId,
        rating: 3,
        reviewedAt: at,
        durationMs: 1000,
        fsrs: {
          dueAt: T0,
          stability: 0,
          stabilityFast: 0,
          difficulty: 0,
          scheduledDays: 0,
          learningStep: 0,
          state: CardState.New,
        },
        createdAt: at,
        updatedAt: at,
      };
    });
    // Close the references: a log needs its card, a card its word, a word its deck.
    const cardIds = new Set([...cardRows.map((c) => c.id), ...logRows.map((l) => l.cardId)]);
    const allCards = [
      ...cardRows,
      ...CARDS.filter((c) => cardIds.has(c.id) && !cardRows.some((r) => r.id === c.id)).map(
        (c): Card => ({
          ...c,
          createdAt: T0,
          updatedAt: T0,
          dueAt: T0,
          stability: 0,
          stabilityFast: 0,
          difficulty: 0,
          scheduledDays: 0,
          learningStep: 0,
          reps: 0,
          lapses: 0,
          state: CardState.New,
        }),
      ),
    ];
    const wordRows: Word[] = words.map(({ w, meaning, t, del }) => ({
      ...w,
      ...stamp(t, del),
      pinyin: '',
      meaning,
      meaningSource: 'user',
      tags: [],
    }));
    const wordIds = new Set([...wordRows.map((w) => w.id), ...allCards.map((c) => c.wordId)]);
    const allWords = [
      ...wordRows,
      ...WORDS.filter((w) => wordIds.has(w.id) && !wordRows.some((r) => r.id === w.id)).map(
        (w): Word => ({
          ...w,
          createdAt: T0,
          updatedAt: T0,
          pinyin: '',
          meaning: 'a',
          meaningSource: 'user',
          tags: [],
        }),
      ),
    ];
    const deckRows: Deck[] = decks.map(({ id, name, t, del }) => ({ id, name, ...stamp(t, del) }));
    const deckIds = new Set([...deckRows.map((d) => d.id), ...allWords.map((w) => w.deckId)]);
    const allDecks = [
      ...deckRows,
      ...DECK_IDS.filter((id) => deckIds.has(id) && !deckRows.some((r) => r.id === id)).map(
        (id): Deck => ({ id, name: id, createdAt: T0, updatedAt: T0 }),
      ),
    ];
    const raw = { decks: allDecks, words: allWords, cards: allCards, reviewLogs: logRows };
    return merge(raw, raw);
  });

// ---------------------------------------------------------------------------------------------

function checkAlgebra([a, b, c]: readonly [SyncData, SyncData, SyncData]) {
  // Valid data never has conflicting logs (the same id is the same append-only log).
  expect(conflictingLogIds(a, b)).toEqual([]);
  expect(conflictingLogIds(b, c)).toEqual([]);
  // Idempotent: a valid state merged with itself is unchanged; merging the same data again too.
  expect(merge(a, a)).toEqual(a);
  const ab = merge(a, b);
  expect(merge(ab, b)).toEqual(ab);
  expect(merge(ab, ab)).toEqual(ab);
  // Commutative.
  expect(merge(b, a)).toEqual(ab);
  // Associative.
  expect(merge(ab, c)).toEqual(merge(a, merge(b, c)));
  // Nothing appended is lost, and the result keeps the app's invariants.
  const logIds = new Set(ab.reviewLogs.map((l) => l.id));
  for (const log of [...a.reviewLogs, ...b.reviewLogs]) expect(logIds.has(log.id)).toBe(true);
  expectValid(ab);
}

describe('merge properties', () => {
  it(
    'devices from a common ancestor: idempotent, commutative, associative',
    () => {
      fc.assert(fc.property(devicesArb, checkAlgebra), PARAMS);
    },
    TIMEOUT,
  );

  it(
    'independent random valid states: idempotent, commutative, associative',
    () => {
      fc.assert(fc.property(fc.tuple(stateArb, stateArb, stateArb), checkAlgebra), PARAMS);
    },
    TIMEOUT,
  );

  it(
    'a log with the same id and other content is always found, in both directions',
    () => {
      fc.assert(
        fc.property(
          stateArb,
          stateArb,
          fc.nat(),
          fc.constantFrom('rating' as const, 'durationMs' as const, 'reviewedAt' as const),
          (a, other, n, field) => {
            fc.pre(a.reviewLogs.length > 0);
            const target = a.reviewLogs[n % a.reviewLogs.length] as ReviewLog;
            const changed: ReviewLog =
              field === 'rating'
                ? { ...target, rating: target.rating === 1 ? 4 : 1 }
                : { ...target, [field]: target[field] + 1 };
            // The other side has the same log (e.g. it merged `a` earlier), with other content.
            const merged = merge(other, a);
            const b: SyncData = {
              ...merged,
              reviewLogs: merged.reviewLogs.map((l) => (l.id === target.id ? changed : l)),
            };
            expect(conflictingLogIds(a, b)).toEqual([target.id]);
            expect(conflictingLogIds(b, a)).toEqual([target.id]);
          },
        ),
        PARAMS,
      );
    },
    TIMEOUT,
  );

  it('the simulation is not trivial: it produces conflicts, ties and duplicates', () => {
    // Guards the generator itself: if a refactor stopped producing duplicates or deletions, the
    // properties above would pass without testing much.
    const samples = fc.sample(devicesArb, { numRuns: 200, seed: SEED });
    const merged = samples.map(([a, b]) => mergeData(a, b));
    expect(merged.some((m) => m.diagnostics.duplicateCardGroups > 0)).toBe(true);
    expect(merged.some((m) => m.diagnostics.duplicateWordGroups > 0)).toBe(true);
    expect(merged.some((m) => m.data.words.some(isDeleted))).toBe(true);
    expect(merged.some((m) => m.data.decks.some(isDeleted))).toBe(true);
    expect(merged.some((m) => m.data.reviewLogs.length > 3)).toBe(true);
  });
});
