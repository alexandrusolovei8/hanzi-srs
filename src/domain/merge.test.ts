import { describe, expect, it } from 'vitest';
import { cardGroupKey, CardState, Grade, type Card } from './card.ts';
import type { Deck } from './deck.ts';
import {
  canonicalJson,
  conflictingLogIds,
  changesSince,
  countFutureRows,
  fingerprint,
  FUTURE_TOLERANCE_MS,
  mergeData,
  planMerge,
  type SyncData,
} from './merge.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';
import type { Word } from './word.ts';

const T0 = Date.UTC(2026, 10, 1);
const deps = fakeDeps();

function deck(id: string, overrides: Partial<Deck> = {}): Deck {
  return { id, name: id, createdAt: T0, updatedAt: T0, ...overrides };
}

function word(id: string, overrides: Partial<Word> = {}): Word {
  return {
    id,
    deckId: 'd1',
    hanzi: '你好',
    pinyin: 'nǐ hǎo',
    meaning: 'hello',
    meaningSource: 'user',
    tags: [],
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  };
}

function card(id: string, wordId: string, overrides: Partial<Card> = {}): Card {
  return makeCard(deps, wordId, 'recognition', { id, createdAt: T0, updatedAt: T0, ...overrides });
}

function reviewed(c: Card, at: number, reps: number): Card {
  return {
    ...c,
    lastReviewAt: at,
    updatedAt: at,
    dueAt: at + 86_400_000 * reps,
    reps,
    state: CardState.Review,
    stability: reps,
  };
}

function data(partial: Partial<SyncData>): SyncData {
  return { decks: [], words: [], cards: [], reviewLogs: [], ...partial };
}

/** One deck, one word with a recognition card: the state both devices start from. */
function base(): SyncData {
  return data({ decks: [deck('d1')], words: [word('w1')], cards: [card('c1', 'w1')] });
}

/** Merges both ways and checks the results are equal (commutativity on each case). */
function mergeBoth(a: SyncData, b: SyncData) {
  const ab = mergeData(a, b);
  expect(mergeData(b, a)).toEqual(ab);
  return ab;
}

const find = <T extends { id: string }>(rows: readonly T[], id: string): T | undefined =>
  rows.find((r) => r.id === id);

describe('canonicalJson', () => {
  it('ignores key order and undefined properties', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: undefined, e: [2, 1] } })).toBe(
      canonicalJson({ a: { e: [2, 1], d: 2 }, b: 1 }),
    );
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  });
});

describe('mergeData', () => {
  it('unites rows that only one side has', () => {
    const a = base();
    const b = data({
      decks: [deck('d2')],
      words: [word('w2', { deckId: 'd2', hanzi: '好' })],
      cards: [card('c2', 'w2')],
    });
    const { data: merged } = mergeBoth(a, b);
    expect(merged.decks.map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(merged.words.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(merged.cards.map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('is a no-op when merging a data set with itself', () => {
    const a = base();
    expect(mergeData(a, a).data).toEqual(a);
    expect(planMerge(a, a).writes).toEqual(data({}));
  });

  describe('same word edited on both devices', () => {
    it('keeps the later edit', () => {
      const a = data({ ...base(), words: [word('w1', { meaning: 'hi', updatedAt: T0 + 10 })] });
      const b = data({ ...base(), words: [word('w1', { meaning: 'hey', updatedAt: T0 + 20 })] });
      expect(find(mergeBoth(a, b).data.words, 'w1')?.meaning).toBe('hey');
    });

    it('breaks a same-millisecond tie the same way whichever side is local', () => {
      const a = data({ ...base(), words: [word('w1', { meaning: 'hi', updatedAt: T0 + 10 })] });
      const b = data({ ...base(), words: [word('w1', { meaning: 'hey', updatedAt: T0 + 10 })] });
      // Canonical JSON order: "hi" > "hey".
      expect(find(mergeBoth(a, b).data.words, 'w1')?.meaning).toBe('hi');
    });
  });

  describe('word edited on one device and deleted on the other', () => {
    const edited = (at: number) =>
      data({ ...base(), words: [word('w1', { meaning: 'hi', updatedAt: at })] });
    const deleted = (at: number) =>
      data({
        ...base(),
        words: [word('w1', { updatedAt: at, deletedAt: at })],
        cards: [card('c1', 'w1', { updatedAt: at, deletedAt: at })],
      });

    it('deletes the word and its cards when the deletion is later', () => {
      const { data: merged } = mergeBoth(edited(T0 + 10), deleted(T0 + 20));
      expect(find(merged.words, 'w1')?.deletedAt).toBe(T0 + 20);
      expect(find(merged.cards, 'c1')?.deletedAt).toBeDefined();
    });

    it('keeps the word and its cards when the edit is later', () => {
      const { data: merged } = mergeBoth(edited(T0 + 30), deleted(T0 + 20));
      expect(find(merged.words, 'w1')).toMatchObject({ meaning: 'hi' });
      expect(find(merged.words, 'w1')?.deletedAt).toBeUndefined();
      expect(find(merged.cards, 'c1')?.deletedAt).toBeUndefined();
    });

    it('lets the deletion win a tie between versions with the same content', () => {
      const same = data({ ...base(), words: [word('w1', { updatedAt: T0 + 20 })] });
      const { data: merged } = mergeBoth(same, deleted(T0 + 20));
      expect(find(merged.words, 'w1')?.deletedAt).toBe(T0 + 20);
    });

    it('decides a same-millisecond edit and delete by content, whichever side is local', () => {
      // Canonical JSON: meaning "hi" > "hello", so the edit wins.
      const { data: merged } = mergeBoth(edited(T0 + 20), deleted(T0 + 20));
      expect(find(merged.words, 'w1')).toMatchObject({ meaning: 'hi' });
      expect(find(merged.words, 'w1')?.deletedAt).toBeUndefined();
    });

    it('is associative when a duplicate deleted by normalization meets a concurrent edit', () => {
      // Minimal counterexample found by the property tests (merge.property.test.ts).
      const t = T0 + 2;
      const a = data({
        decks: [deck('d1')],
        words: [word('w1', { updatedAt: t, meaning: 'a' }), word('w2', { deletedAt: T0 })],
      });
      const b = data({
        decks: [deck('d1')],
        words: [word('w1', { deletedAt: T0 }), word('w2', { updatedAt: t })],
      });
      const c = data({ decks: [deck('d1')], words: [word('w1', { updatedAt: t, meaning: 'b' })] });
      const left = mergeData(mergeData(a, b).data, c).data;
      expect(mergeData(a, mergeData(b, c).data).data).toEqual(left);
      expect(find(left.words, 'w1')).toMatchObject({ meaning: 'b', deletedAt: t });
    });

    it('reactivates the cards of a word restored on the other device', () => {
      const restored = data({
        ...base(),
        words: [word('w1', { updatedAt: T0 + 40 })],
        cards: [card('c1', 'w1', { updatedAt: T0 + 40 })],
      });
      const { data: merged } = mergeBoth(deleted(T0 + 20), restored);
      expect(find(merged.cards, 'c1')?.deletedAt).toBeUndefined();
    });
  });

  describe('card reviewed on both devices', () => {
    const c = card('c1', 'w1');
    const onA = reviewed(c, T0 + 100, 1);
    const onB = reviewed(c, T0 + 200, 1);
    const logA = makeReviewLog(deps, c, { id: 'la', reviewedAt: T0 + 100 });
    const logB = makeReviewLog(deps, c, { id: 'lb', reviewedAt: T0 + 200 });

    it('keeps the FSRS state of the latest review and every log', () => {
      const a = data({ ...base(), cards: [onA], reviewLogs: [logA] });
      const b = data({ ...base(), cards: [onB], reviewLogs: [logB] });
      const { data: merged } = mergeBoth(a, b);
      expect(find(merged.cards, 'c1')).toEqual(onB);
      expect(merged.reviewLogs.map((l) => l.id)).toEqual(['la', 'lb']);
    });

    it('counts the card as reviewed on both sides (its older state is discarded)', () => {
      const a = data({ ...base(), cards: [onA], reviewLogs: [logA] });
      const b = data({ ...base(), cards: [onB], reviewLogs: [logB] });
      expect(mergeBoth(a, b).diagnostics.cardsReviewedOnBoth).toBe(1);
      // Reviewed on one side only (the other has the same logs or fewer): nothing is discarded.
      const ahead = data({ ...base(), cards: [onB], reviewLogs: [logA, logB] });
      expect(mergeBoth(a, ahead).diagnostics.cardsReviewedOnBoth).toBe(0);
      expect(mergeBoth(base(), a).diagnostics.cardsReviewedOnBoth).toBe(0);
    });

    it('prefers more reviews on the same lastReviewAt, and takes the latest updatedAt', () => {
      const more = { ...reviewed(c, T0 + 100, 2), updatedAt: T0 + 100 };
      const touched = { ...onA, updatedAt: T0 + 500 };
      const { data: merged } = mergeBoth(
        data({ ...base(), cards: [more] }),
        data({ ...base(), cards: [touched] }),
      );
      expect(find(merged.cards, 'c1')).toEqual({ ...more, updatedAt: T0 + 500 });
    });

    it('is associative when copies of a card disagree on createdAt', () => {
      // Same id, lastReviewAt, reps and lapses; only createdAt and the scheduling fields differ.
      const at = (createdAt: number, stability: number) =>
        data({
          ...base(),
          cards: [{ ...reviewed(c, T0 + 100, 1), createdAt: T0 + createdAt, stability }],
        });
      const [a, b, cc] = [at(5, 1), at(1, 2), at(3, 3)];
      const left = mergeData(mergeData(a, b).data, cc).data;
      expect(mergeData(a, mergeData(b, cc).data).data).toEqual(left);
    });

    it('prefers a reviewed card over a never-reviewed one', () => {
      const { data: merged } = mergeBoth(base(), data({ ...base(), cards: [onA] }));
      expect(find(merged.cards, 'c1')?.reps).toBe(1);
    });
  });

  describe('repeated ReviewLog', () => {
    const c = card('c1', 'w1');
    const log = makeReviewLog(deps, c, { id: 'l1', reviewedAt: T0 + 100 });

    it('keeps one copy of the same log, no conflict', () => {
      const a = data({ ...base(), reviewLogs: [log] });
      const result = mergeBoth(a, data({ ...base(), reviewLogs: [{ ...log }] }));
      expect(result.data.reviewLogs).toEqual([log]);
      expect(conflictingLogIds(a, data({ ...base(), reviewLogs: [{ ...log }] }))).toEqual([]);
    });

    it('finds a log with the same id and other content, in both directions', () => {
      const a = data({ ...base(), reviewLogs: [log] });
      const b = data({ ...base(), reviewLogs: [{ ...log, rating: Grade.Again }] });
      expect(conflictingLogIds(a, b)).toEqual(['l1']);
      expect(conflictingLogIds(b, a)).toEqual(['l1']);
    });
  });

  describe('duplicate cards (both devices generated the production card)', () => {
    const p = (id: string) => makeCard(deps, 'w1', 'production', { id, createdAt: T0 });

    it('keeps the reviewed one active and the other inactive with its logs', () => {
      const pa = reviewed(p('pa'), T0 + 100, 1);
      const pb = reviewed(p('pb'), T0 + 50, 1);
      const logB = makeReviewLog(deps, p('pb'), { id: 'lb', reviewedAt: T0 + 50 });
      const result = mergeBoth(
        data({ ...base(), cards: [card('c1', 'w1'), pa] }),
        data({ ...base(), cards: [card('c1', 'w1'), pb], reviewLogs: [logB] }),
      );
      expect(find(result.data.cards, 'pa')?.deletedAt).toBeUndefined();
      expect(find(result.data.cards, 'pb')).toMatchObject({ deletedAt: pb.updatedAt });
      expect(result.data.reviewLogs.map((l) => l.id)).toEqual(['lb']);
      expect(result.diagnostics.duplicateCardGroups).toBe(1);
      expect(cardGroupKey(pa)).toBe(cardGroupKey(pb));
    });

    it('picks by id when neither was reviewed, and does not report it again', () => {
      const first = mergeBoth(
        data({ ...base(), cards: [card('c1', 'w1'), p('pa')] }),
        data({ ...base(), cards: [card('c1', 'w1'), p('pb')] }),
      );
      expect(find(first.data.cards, 'pb')?.deletedAt).toBeUndefined();
      expect(find(first.data.cards, 'pa')?.deletedAt).toBeDefined();
      expect(mergeData(first.data, first.data).diagnostics.duplicateCardGroups).toBe(0);
    });
  });

  describe('duplicate words (same deck + hanzi added on both devices)', () => {
    it('keeps the most recently changed word; the other and its cards become inactive', () => {
      const a = data({
        decks: [deck('d1')],
        words: [word('wa', { updatedAt: T0 + 10 })],
        cards: [card('ca', 'wa')],
      });
      const b = data({
        decks: [deck('d1')],
        words: [word('wb', { updatedAt: T0 + 20 })],
        cards: [card('cb', 'wb')],
      });
      const result = mergeBoth(a, b);
      expect(find(result.data.words, 'wb')?.deletedAt).toBeUndefined();
      expect(find(result.data.words, 'wa')).toMatchObject({
        updatedAt: T0 + 10,
        deletedAt: T0 + 10,
      });
      expect(find(result.data.cards, 'ca')?.deletedAt).toBeDefined();
      expect(find(result.data.cards, 'cb')?.deletedAt).toBeUndefined();
      expect(result.diagnostics.duplicateWordGroups).toBe(1);
      // Stable: merging again changes nothing and reports nothing.
      expect(mergeData(result.data, a).data).toEqual(result.data);
      expect(mergeData(result.data, result.data).diagnostics.duplicateWordGroups).toBe(0);
    });
  });

  describe('duplicate words the user may miss (preview warnings)', () => {
    it('(a) lists a studied word that a newer, never-reviewed copy deactivates', () => {
      const studied = card('ca', 'wa');
      const a = data({
        decks: [deck('d1')],
        words: [word('wa', { updatedAt: T0 + 10 })],
        cards: [reviewed(studied, T0 + 5, 3)],
        reviewLogs: [makeReviewLog(deps, studied, { id: 'la', reviewedAt: T0 + 5 })],
      });
      const b = data({
        decks: [deck('d1')],
        words: [word('wb', { updatedAt: T0 + 20 })], // e.g. the same CSV imported again
        cards: [card('cb', 'wb')],
      });
      const result = mergeBoth(a, b);
      expect(result.diagnostics.studiedWordsDeactivated).toEqual([{ id: 'wa', hanzi: '你好' }]);
      expect(result.diagnostics.wordsHiddenByDeletedCopy).toEqual([]);
      // Already resolved by an earlier merge: not reported again.
      expect(mergeData(result.data, result.data).diagnostics.studiedWordsDeactivated).toEqual([]);
    });

    it('(b) lists an active word hidden because a deleted copy is more recent', () => {
      const a = data({ decks: [deck('d1')], words: [word('wa', { updatedAt: T0 + 10 })] });
      const b = data({
        decks: [deck('d1')],
        words: [word('wb', { updatedAt: T0 + 20, deletedAt: T0 + 20 })],
      });
      const result = mergeBoth(a, b);
      expect(result.diagnostics.wordsHiddenByDeletedCopy).toEqual([{ id: 'wa', hanzi: '你好' }]);
      expect(result.diagnostics.studiedWordsDeactivated).toEqual([]);
      expect(find(result.data.words, 'wa')?.deletedAt).toBeDefined();
    });

    it('leaves duplicates in a deleted deck to the deck cascade warning', () => {
      const a = data({ decks: [deck('d1')], words: [word('wa', { updatedAt: T0 + 10 })] });
      const b = data({
        decks: [deck('d1', { updatedAt: T0 + 30, deletedAt: T0 + 30 })],
        words: [word('wb', { updatedAt: T0 + 30, deletedAt: T0 + 30 })],
      });
      const { diagnostics } = mergeBoth(a, b);
      expect(diagnostics.wordsHiddenByDeletedCopy).toEqual([]);
      expect(diagnostics.cascadeDeletedWords).toBe(1);
    });

    it('reports nothing for an unstudied duplicate replaced by an active copy', () => {
      const a = data({ decks: [deck('d1')], words: [word('wa', { updatedAt: T0 + 10 })] });
      const b = data({ decks: [deck('d1')], words: [word('wb', { updatedAt: T0 + 20 })] });
      const { diagnostics } = mergeBoth(a, b);
      expect(diagnostics.studiedWordsDeactivated).toEqual([]);
      expect(diagnostics.wordsHiddenByDeletedCopy).toEqual([]);
    });
  });

  describe('deck deleted on one device', () => {
    it('stays deleted even if renamed later elsewhere, and deletes words added there', () => {
      const a = data({ decks: [deck('d1', { updatedAt: T0 + 10, deletedAt: T0 + 10 })] });
      const b = data({
        decks: [deck('d1', { name: 'renamed', updatedAt: T0 + 50 })],
        words: [word('w1', { updatedAt: T0 + 40 })],
        cards: [card('c1', 'w1')],
      });
      const result = mergeBoth(a, b);
      expect(find(result.data.decks, 'd1')?.deletedAt).toBe(T0 + 10);
      expect(find(result.data.words, 'w1')).toMatchObject({ deletedAt: T0 + 40 });
      expect(find(result.data.cards, 'c1')?.deletedAt).toBeDefined();
      expect(result.diagnostics.cascadeDeletedWords).toBe(1);
    });
  });
});

describe('planMerge', () => {
  it('counts added, updated, restored, deleted and unchanged rows and writes only changes', () => {
    const local = data({
      decks: [deck('d1')],
      words: [
        word('w1'),
        word('w2', { hanzi: '二', updatedAt: T0 + 1, deletedAt: T0 + 1 }),
        word('w3', { hanzi: '三' }),
        word('w4', { hanzi: '四' }),
      ],
    });
    const incoming = data({
      decks: [deck('d1')],
      words: [
        word('w1'),
        word('w2', { hanzi: '二', updatedAt: T0 + 5 }),
        word('w3', { hanzi: '三', updatedAt: T0 + 5, deletedAt: T0 + 5 }),
        word('w4', { hanzi: '四', meaning: 'four', updatedAt: T0 + 5 }),
        word('w5', { hanzi: '五' }),
      ],
    });
    const plan = planMerge(local, incoming);
    expect(plan.changes.words).toEqual({
      added: 1,
      updated: 1,
      restored: 1,
      deleted: 1,
      unchanged: 1,
    });
    expect(plan.changes.decks.unchanged).toBe(1);
    expect(plan.writes.words.map((w) => w.id)).toEqual(['w2', 'w3', 'w4', 'w5']);
    expect(plan.writes.decks).toEqual([]);
  });

  it('counts new logs and a hidden change to a deleted row as unchanged', () => {
    const c = card('c1', 'w1');
    const local = data({
      decks: [deck('d1')],
      words: [word('w1', { updatedAt: T0 + 1, deletedAt: T0 + 1 })],
      cards: [{ ...c, updatedAt: T0 + 1, deletedAt: T0 + 1 }],
    });
    const incoming = data({
      decks: [deck('d1')],
      words: [word('w1', { meaning: 'x', updatedAt: T0 + 2, deletedAt: T0 + 2 })],
      cards: [c],
      reviewLogs: [makeReviewLog(deps, c, { id: 'l1' })],
    });
    const plan = planMerge(local, incoming);
    expect(plan.changes.words.unchanged).toBe(1);
    expect(plan.writes.words).toHaveLength(1);
    expect(plan.changes.reviewLogsAdded).toBe(1);
  });
});

describe('changesSince', () => {
  it('counts rows added or changed and logs added since the fingerprint, by id', () => {
    const c = card('c1', 'w1');
    const after = base();
    const fp = fingerprint(after);
    expect(changesSince(fp, after)).toEqual({ decks: 0, words: 0, cards: 0, reviews: 0 });

    const later = data({
      decks: [deck('d1', { name: 'renamed', updatedAt: T0 + 5 })],
      words: [word('w1'), word('w2', { hanzi: '二' })],
      cards: [reviewed(c, T0 + 9, 1)],
      reviewLogs: [makeReviewLog(deps, c, { id: 'l1', reviewedAt: T0 - 1 })],
    });
    expect(changesSince(fp, later)).toEqual({ decks: 1, words: 1, cards: 1, reviews: 1 });
  });
});

describe('countFutureRows', () => {
  it('counts rows more than 24 h ahead of the clock', () => {
    const now = T0;
    const d = data({
      decks: [deck('d1', { updatedAt: now + FUTURE_TOLERANCE_MS })],
      words: [word('w1', { updatedAt: now + FUTURE_TOLERANCE_MS + 1 })],
    });
    expect(countFutureRows(d, now)).toBe(1);
  });
});
