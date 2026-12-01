import { describe, expect, it } from 'vitest';
import { Grade, type Card, type CardLookup, type ReviewLog } from './card.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';
import { weakWords, type WeakWordsInput } from './weakWords.ts';
import type { Word } from './word.ts';

const DAY_MS = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 2, 15, 12);
const SINCE = NOW - 14 * DAY_MS;

function word(id: string, hanzi: string): Word {
  return {
    id,
    deckId: 'd1',
    hanzi,
    pinyin: 'x',
    meaning: 'm',
    meaningSource: 'user',
    tags: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

let seq = 0;
function card(wordId: string, extra: Partial<Card> = {}): Card {
  seq++;
  return makeCard(fakeDeps(), wordId, 'recognition', { id: `c${String(seq)}`, ...extra });
}

function log(c: Card, rating: Grade, reviewedAt = NOW - DAY_MS): ReviewLog {
  seq++;
  return makeReviewLog(fakeDeps(), c, { id: `l${String(seq)}`, rating, reviewedAt });
}

function input(overrides: Partial<WeakWordsInput>): WeakWordsInput {
  const cards = overrides.cards ?? [];
  const lookup: CardLookup = new Map(cards.map((c) => [c.id, c]));
  return { words: [], cards, logs: [], lookup, since: SINCE, ...overrides };
}

describe('weakWords', () => {
  it('ranks by Again ratings, then lapses, then ratings, then hanzi', () => {
    const [a, b, c, d] = [word('a', '一'), word('b', '二'), word('c', '三'), word('d', '四')];
    const ca = card('a');
    const cb = card('b', { lapses: 3 });
    const cc = card('c', { lapses: 3 });
    const cd = card('d');
    const result = weakWords(
      input({
        words: [a, b, c, d],
        cards: [ca, cb, cc, cd],
        logs: [
          log(ca, Grade.Again),
          log(ca, Grade.Again),
          log(cb, Grade.Again),
          log(cc, Grade.Again),
          log(cc, Grade.Good),
          log(cd, Grade.Good),
        ],
      }),
    );
    expect(result.map((w) => [w.word.hanzi, w.again, w.lapses, w.ratings])).toEqual([
      ['一', 2, 0, 2],
      ['三', 1, 3, 2],
      ['二', 1, 3, 1],
    ]);
  });

  it('breaks full ties by hanzi and then by id', () => {
    const words = [word('z', '好'), word('y', '你'), word('x', '你')];
    const cards = words.map((w) => card(w.id, { lapses: 1 }));
    const result = weakWords(input({ words, cards }));
    expect(result.map((w) => w.word.id)).toEqual(['x', 'y', 'z']);
  });

  it('ignores logs before the window but keeps lapses, which are all-time', () => {
    const w = word('a', '一');
    const c = card('a', { lapses: 1 });
    const result = weakWords(
      input({ words: [w], cards: [c], logs: [log(c, Grade.Again, SINCE - 1)] }),
    );
    expect(result).toEqual([{ word: w, again: 0, ratings: 0, lapses: 1 }]);
  });

  it('counts a merged duplicate once: logs through the lookup, lapses per word and kind', () => {
    const w = word('a', '一');
    const active = card('a', { lapses: 2 });
    const inactive = card('a', { lapses: 1, deletedAt: 1 });
    const production = card('a', { kind: 'production', lapses: 1 });
    const result = weakWords(
      input({
        words: [w],
        cards: [active, inactive, production],
        logs: [log(inactive, Grade.Again), log(active, Grade.Hard)],
      }),
    );
    expect(result).toEqual([{ word: w, again: 1, ratings: 2, lapses: 3 }]);
  });

  it('leaves out words without Again or lapses, other words and unknown cards', () => {
    const w = word('a', '一');
    const c = card('a');
    const other = card('other-deck', { lapses: 5 });
    const orphanLog = makeReviewLog(fakeDeps(), card('gone'), { rating: Grade.Again });
    const result = weakWords(
      input({
        words: [w],
        cards: [c, other],
        logs: [log(c, Grade.Good), log(other, Grade.Again), orphanLog],
        lookup: new Map([
          [c.id, c],
          [other.id, other],
        ]),
      }),
    );
    expect(result).toEqual([]);
  });
});
