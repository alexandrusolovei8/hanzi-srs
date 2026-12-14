import { describe, expect, it } from 'vitest';
import { CardState, Grade, type Card } from './card.ts';
import { studyDay } from './day.ts';
import {
  canProduce,
  eligibleCards,
  isDrawable,
  MAX_DRAWABLE_LENGTH,
  queueCandidates,
} from './production.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';
import type { Word } from './word.ts';

const word = (
  hanzi: string,
  tags: string[] = [],
  meaning = 'm',
): Pick<Word, 'hanzi' | 'tags' | 'meaning'> => ({
  hanzi,
  tags,
  meaning,
});

describe('isDrawable', () => {
  it.each(['好', '你好', '图书馆', '中华民族', '𠀀'])('"%s" is drawable', (hanzi) => {
    expect(isDrawable(word(hanzi))).toBe(true);
  });

  it.each([
    ['too long', '中华人民共和国'],
    ['one over the limit', '一二三四五'],
    ['not all Han', 'T恤'],
    ['punctuation', '你好！'],
    ['a space', '你 好'],
    ['empty', ''],
  ])('rejects %s', (_, hanzi) => {
    expect(isDrawable(word(hanzi))).toBe(false);
  });

  it('allows exactly the maximum length', () => {
    expect(isDrawable(word('一'.repeat(MAX_DRAWABLE_LENGTH)))).toBe(true);
  });

  it('rejects the tags sentence and morpheme, in any case; other tags are fine', () => {
    expect(isDrawable(word('你好', ['sentence']))).toBe(false);
    expect(isDrawable(word('氵', ['Morpheme']))).toBe(false);
    expect(isDrawable(word('你好', ['HSK1', 'greetings']))).toBe(true);
  });
});

describe('canProduce', () => {
  it('needs a drawable word with a meaning', () => {
    expect(canProduce(word('你好', [], 'hello'))).toBe(true);
    expect(canProduce(word('你好', [], ''))).toBe(false);
    expect(canProduce(word('你好', [], '   '))).toBe(false);
    expect(canProduce(word('你好', ['sentence'], 'hello'))).toBe(false);
  });
});

// 2026-03-02 10:00 UTC; study day 04:00 → 04:00 UTC.
const T0 = Date.UTC(2026, 2, 2, 10);
const DAY = studyDay(T0, { timeZone: 'UTC', cutoffHour: 4 });

function fixture() {
  const deps = fakeDeps();
  const words = new Map<string, Word>();
  const addWord = (id: string, hanzi: string, meaning = 'm', tags: string[] = []) => {
    words.set(id, {
      id,
      deckId: 'd',
      hanzi,
      pinyin: '',
      meaning,
      meaningSource: 'user',
      tags,
      createdAt: 0,
      updatedAt: 0,
    });
  };
  const card = (wordId: string, kind: Card['kind'], overrides: Partial<Card> = {}) =>
    makeCard(deps, wordId, kind, overrides);
  return { deps, words, addWord, card };
}

describe('eligibleCards', () => {
  it('keeps every recognition card, New included', () => {
    const { words, addWord, card } = fixture();
    addWord('w1', '你好');
    const r = card('w1', 'recognition');
    expect(eligibleCards([r], words)).toEqual([r]);
  });

  it('holds a production card until the recognition card has left New', () => {
    const { words, addWord, card } = fixture();
    addWord('w1', '你好');
    const p = card('w1', 'production');
    const newRecognition = card('w1', 'recognition');
    expect(eligibleCards([newRecognition, p], words)).toEqual([newRecognition]);

    for (const state of [CardState.Learning, CardState.Review, CardState.Relearning]) {
      const seen = { ...newRecognition, state };
      expect(eligibleCards([seen, p], words)).toEqual([seen, p]);
    }
  });

  it('keeps a production card of a New word when requireRecognitionSeen is false', () => {
    const { words, addWord, card } = fixture();
    addWord('w1', '你好', 'hello');
    const r = card('w1', 'recognition');
    const p = card('w1', 'production');
    expect(eligibleCards([r, p], words, { requireRecognitionSeen: false })).toEqual([r, p]);
    expect(eligibleCards([p], words, { requireRecognitionSeen: false })).toEqual([p]);
  });

  it('drops a production card without its recognition card, or whose word no longer qualifies', () => {
    const { words, addWord, card } = fixture();
    addWord('alone', '你好');
    addWord('noMeaning', '谢谢', '');
    addWord('sentence', '我是学生', 'I am a student', ['sentence']);
    addWord('long', '中华人民共和国');
    const cards = ['noMeaning', 'sentence', 'long'].flatMap((id) => [
      card(id, 'recognition', { state: CardState.Review }),
      card(id, 'production'),
    ]);
    const orphan = card('missing', 'production');
    const result = eligibleCards([card('alone', 'production'), orphan, ...cards], words);
    expect(result.every((c) => c.kind === 'recognition')).toBe(true);
    expect(result).toHaveLength(3);
  });
});

describe('queueCandidates — one card per word per study day', () => {
  /** A word with a seen recognition card and a production card, both studiable. */
  function siblings() {
    const f = fixture();
    f.addWord('w1', '你好');
    const r = f.card('w1', 'recognition', { state: CardState.Review });
    const p = f.card('w1', 'production', { state: CardState.Review });
    return { ...f, r, p };
  }

  it('offers both siblings while neither was shown today', () => {
    const { words, r, p } = siblings();
    expect(queueCandidates({ cards: [r, p], wordById: words, logs: [], day: DAY })).toEqual([r, p]);
  });

  it('holds the other card once one was reviewed today, and keeps the reviewed one', () => {
    const { deps, words, r, p } = siblings();
    const log = makeReviewLog(deps, r, { reviewedAt: T0 });
    expect(queueCandidates({ cards: [r, p], wordById: words, logs: [log], day: DAY })).toEqual([r]);
    const logP = makeReviewLog(deps, p, { reviewedAt: T0 });
    expect(queueCandidates({ cards: [r, p], wordById: words, logs: [logP], day: DAY })).toEqual([
      p,
    ]);
  });

  it('counts any rating in the study day, relearning included ("shown today")', () => {
    const { deps, words, r, p } = siblings();
    for (const [state, rating] of [
      [CardState.New, Grade.Good],
      [CardState.Learning, Grade.Again],
      [CardState.Review, Grade.Hard],
      [CardState.Relearning, Grade.Easy],
    ] as const) {
      const log = makeReviewLog(deps, p, { reviewedAt: DAY.start, rating, fsrs: { ...p, state } });
      expect(queueCandidates({ cards: [r, p], wordById: words, logs: [log], day: DAY })).toEqual([
        p,
      ]);
    }
  });

  it('ignores reviews outside the study day (yesterday, or after the next cutoff)', () => {
    const { deps, words, r, p } = siblings();
    const logs = [
      makeReviewLog(deps, r, { reviewedAt: DAY.start - 1 }),
      makeReviewLog(deps, r, { reviewedAt: DAY.end }),
    ];
    expect(queueCandidates({ cards: [r, p], wordById: words, logs, day: DAY })).toEqual([r, p]);
  });

  it('never holds a sibling that is in learning steps (Learning or Relearning)', () => {
    const { deps, words, r, p } = siblings();
    // E.g. recognition rated Again just before the cutoff; production shown just after it.
    for (const state of [CardState.Learning, CardState.Relearning]) {
      const learning = { ...r, state };
      const log = makeReviewLog(deps, p, { reviewedAt: T0 });
      expect(
        queueCandidates({ cards: [learning, p], wordById: words, logs: [log], day: DAY }),
      ).toEqual([learning, p]);
    }
  });

  it('keeps both cards when both were shown today (neither is cut mid-learning)', () => {
    const { deps, words, r, p } = siblings();
    const logs = [
      makeReviewLog(deps, r, { reviewedAt: T0 }),
      makeReviewLog(deps, p, { reviewedAt: T0 }),
    ];
    expect(queueCandidates({ cards: [r, p], wordById: words, logs, day: DAY })).toEqual([r, p]);
  });

  it('only affects cards of the same word, and ignores logs of unknown cards', () => {
    const { deps, words, addWord, card, r, p } = siblings();
    addWord('w2', '谢谢');
    const other = card('w2', 'recognition');
    const logs = [
      makeReviewLog(deps, other, { reviewedAt: T0 }),
      makeReviewLog(deps, card('gone', 'recognition'), { reviewedAt: T0 }),
    ];
    expect(queueCandidates({ cards: [r, p, other], wordById: words, logs, day: DAY })).toEqual([
      r,
      p,
      other,
    ]);
  });

  it('still applies eligibility: a production card of a word not yet seen never enters', () => {
    const { words, addWord, card } = fixture();
    addWord('w1', '你好');
    const r = card('w1', 'recognition');
    const p = card('w1', 'production');
    expect(queueCandidates({ cards: [r, p], wordById: words, logs: [], day: DAY })).toEqual([r]);
  });
});

describe('queueCandidates — logs of a duplicate deactivated by a merge', () => {
  it('count for the active card of the same word and kind', () => {
    const f = fixture();
    f.addWord('w1', '你好');
    const r = f.card('w1', 'recognition', { state: CardState.Review });
    const p = f.card('w1', 'production', { state: CardState.Review });
    // The other device's production card of w1, inactive after the merge, rated today.
    const duplicate = f.card('w1', 'production', { state: CardState.Review, deletedAt: 1 });
    const logs = [makeReviewLog(f.deps, duplicate, { reviewedAt: T0 })];
    const lookup = new Map([r, p, duplicate].map((c) => [c.id, c]));

    // p counts as shown today (kept); its sibling r waits until tomorrow.
    expect(queueCandidates({ cards: [r, p], wordById: f.words, logs, day: DAY, lookup })).toEqual([
      p,
    ]);
    // Without the lookup the log's card is unknown and holds nothing.
    expect(queueCandidates({ cards: [r, p], wordById: f.words, logs, day: DAY })).toEqual([r, p]);
  });
});
