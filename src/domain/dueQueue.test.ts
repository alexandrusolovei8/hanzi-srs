import { describe, expect, it } from 'vitest';
import { CardState, Grade, type Card, type CardLookup } from './card.ts';
import { studyDay } from './day.ts';
import { assembleDueQueue, type DueQueueInput } from './dueQueue.ts';
import { DEFAULT_QUEUE_SETTINGS } from './queue.ts';
import { fakeDeps } from './test-utils/fakes.ts';
import { makeCard, makeReviewLog } from './test-utils/fixtures.ts';
import type { Word } from './word.ts';

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
// 2026-03-02 10:00 Madrid (09:00 UTC); study day runs 04:00 → 04:00 local.
const NOW = Date.UTC(2026, 2, 2, 9);
const DAY = studyDay(NOW, { timeZone: 'Europe/Madrid', cutoffHour: 4 });

function word(id: string, hanzi: string, deckId = 'd1'): Word {
  return {
    id,
    deckId,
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
  return makeCard(fakeDeps(), wordId, 'recognition', {
    id: `c${String(seq).padStart(3, '0')}`,
    createdAt: seq,
    dueAt: NOW,
    ...extra,
  });
}

function input(overrides: Partial<DueQueueInput>): DueQueueInput {
  return {
    words: [],
    cards: [],
    todayLogs: [],
    lookup: new Map(),
    now: NOW,
    day: DAY,
    settings: DEFAULT_QUEUE_SETTINGS,
    ...overrides,
  };
}

describe('assembleDueQueue', () => {
  it('queues only cards whose word is among the given words (topic or missing word)', () => {
    const inDeck = card('w1');
    const otherDeck = card('w2');
    const orphan = card('gone');
    const { queue, wordById } = assembleDueQueue(
      input({ words: [word('w1', '你')], cards: [inDeck, otherDeck, orphan] }),
    );
    expect(queue.cards.map((c) => c.id)).toEqual([inDeck.id]);
    expect([...wordById.keys()]).toEqual(['w1']);
  });

  it('applies production eligibility: a production card waits until recognition left New', () => {
    const recognition = card('w1');
    const production = card('w1', { kind: 'production' });
    const { queue } = assembleDueQueue(
      input({ words: [word('w1', '你好')], cards: [recognition, production] }),
    );
    expect(queue.cards.map((c) => c.id)).toEqual([recognition.id]);
  });

  it('holds a sibling once another card of the word was rated today', () => {
    const recognition = card('w1', { state: CardState.Review, dueAt: NOW + 30 * DAY_MS });
    const production = card('w1', { kind: 'production', state: CardState.Review });
    const log = makeReviewLog(fakeDeps(), recognition, { reviewedAt: NOW - MINUTE });
    const lookup: CardLookup = new Map([[recognition.id, recognition]]);
    const { queue } = assembleDueQueue(
      input({
        words: [word('w1', '你好')],
        cards: [recognition, production],
        todayLogs: [log],
        lookup,
      }),
    );
    expect(queue.cards).toEqual([]);
  });

  it('counts the new-card limit from today logs, per word and kind through the lookup', () => {
    // A duplicate deactivated by a merge (not in `cards`) was introduced today: it uses the limit.
    const inactive = card('w9');
    const log = makeReviewLog(fakeDeps(), inactive, {
      reviewedAt: NOW - MINUTE,
      fsrs: { ...makeReviewLog(fakeDeps(), inactive).fsrs, state: CardState.New },
    });
    const fresh = [card('w1'), card('w2')];
    const { queue } = assembleDueQueue(
      input({
        words: [word('w1', '一'), word('w2', '二')],
        cards: fresh,
        todayLogs: [log],
        lookup: new Map([[inactive.id, inactive]]),
        settings: { ...DEFAULT_QUEUE_SETTINGS, newPerDay: 2 },
      }),
    );
    expect(queue.counts.new).toBe(1);
    expect(queue.cards.map((c) => c.id)).toEqual([fresh[0]?.id]);
  });

  it('counts the review limit from today logs and reports it', () => {
    const done = card('w1', { state: CardState.Review, dueAt: NOW + 30 * DAY_MS });
    const log = makeReviewLog(fakeDeps(), done, {
      reviewedAt: NOW - MINUTE,
      rating: Grade.Good,
      fsrs: { ...makeReviewLog(fakeDeps(), done).fsrs, state: CardState.Review },
    });
    const due = card('w2', { state: CardState.Review, dueAt: NOW - DAY_MS });
    const { queue } = assembleDueQueue(
      input({
        words: [word('w1', '一'), word('w2', '二')],
        cards: [done, due],
        todayLogs: [log],
        lookup: new Map([[done.id, done]]),
        settings: { ...DEFAULT_QUEUE_SETTINGS, maxReviewsPerDay: 1 },
      }),
    );
    expect(queue.cards).toEqual([]);
    expect(queue.reviewLimitReached).toBe(1);
  });
});
