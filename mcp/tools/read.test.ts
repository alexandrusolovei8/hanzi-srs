// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_DECKS_LISTED, dueSummary, listDecks, weakWordsSummary } from './read.ts';
import { card, DAY_MS, deck, NOW, syntheticBackup, TIME_ZONE, word } from '../test-utils/backup.ts';
import { CardState } from '../../src/domain/card.ts';

const ctx = { now: NOW, timeZone: TIME_ZONE, backupName: 'synthetic.json' };

describe('listDecks', () => {
  it('lists active decks by name with word counts and what is due now', () => {
    expect(listDecks(syntheticBackup(), ctx)).toEqual({
      backupFile: 'synthetic.json',
      exportedAt: new Date(NOW - 2 * 60 * 60_000).toISOString(),
      studyDay: '2026-03-02',
      decks: [
        { id: 'd-food', name: 'Food', words: 2, dueNow: { learning: 0, review: 0, new: 1 } },
        { id: 'd-hsk1', name: 'HSK 1', words: 2, dueNow: { learning: 0, review: 1, new: 1 } },
      ],
      decksNotListed: 0,
      note: expect.stringContaining('default settings') as unknown,
    });
  });

  it('cleans deck names and caps the list', () => {
    const decks = Array.from({ length: MAX_DECKS_LISTED + 2 }, (_, i) =>
      deck(`d${String(i).padStart(3, '0')}`, `Deck‮${String(i).padStart(3, '0')}\n`),
    );
    const result = listDecks(syntheticBackup({ decks, words: [], cards: [], reviewLogs: [] }), ctx);
    expect(result.decks).toHaveLength(MAX_DECKS_LISTED);
    expect(result.decks[0]?.name).toBe('Deck 000');
    expect(result.decksNotListed).toBe(2);
  });
});

describe('dueSummary', () => {
  it('builds the queue like the app, across decks, with the next cards', () => {
    expect(dueSummary(syntheticBackup(), { limit: 10 }, ctx)).toEqual({
      ok: true,
      value: expect.objectContaining({
        studyDay: '2026-03-02',
        timeZone: TIME_ZONE,
        counts: { learning: 0, review: 1, new: 2 },
        next: [
          {
            hanzi: '你好',
            pinyin: 'nǐ hǎo',
            meaning: 'hello',
            kind: 'recognition',
            state: 'review',
          },
          { hanzi: '米饭', pinyin: 'mǐfàn', meaning: 'rice', kind: 'recognition', state: 'new' },
          {
            hanzi: '谢谢',
            pinyin: 'xièxie',
            meaning: 'thank you',
            kind: 'recognition',
            state: 'new',
          },
        ],
      }) as unknown,
    });
  });

  it('limits to one deck and to `limit` cards', () => {
    const result = dueSummary(syntheticBackup(), { deckId: 'd-hsk1', limit: 1 }, ctx);
    expect(result.ok && result.value).toMatchObject({
      counts: { learning: 0, review: 1, new: 1 },
      next: [{ hanzi: '你好' }],
    });
  });

  it('reports when to come back and a reached review limit', () => {
    const learning = card('c-l', 'w-l', { state: CardState.Learning, dueAt: NOW + 60 * 60_000 });
    const backup = syntheticBackup({
      decks: [deck('d', 'D')],
      words: [word('w-l', 'd', '学')],
      cards: [learning],
      reviewLogs: [],
    });
    const result = dueSummary(backup, { limit: 5 }, ctx);
    expect(result.ok && result.value).toMatchObject({
      counts: { learning: 0, review: 0, new: 0 },
      comeBackAt: new Date(NOW + 60 * 60_000).toISOString(),
      next: [],
    });

    const reviews = Array.from({ length: 201 }, (_, i) =>
      card(`c${String(i)}`, `w${String(i)}`, { state: CardState.Review, dueAt: NOW - DAY_MS }),
    );
    const many = syntheticBackup({
      decks: [deck('d', 'D')],
      words: reviews.map((c, i) => word(c.wordId, 'd', `字${String(i)}`)),
      cards: reviews,
      reviewLogs: [],
    });
    const limited = dueSummary(many, { limit: 1 }, ctx);
    expect(limited.ok && limited.value).toMatchObject({ reviewLimitReached: 200 });
  });

  it('rejects an unknown or deleted deck', () => {
    expect(dueSummary(syntheticBackup(), { deckId: 'd-old', limit: 1 }, ctx)).toEqual({
      ok: false,
      error: expect.stringContaining('list_decks') as unknown,
    });
  });
});

describe('weakWordsSummary', () => {
  it('ranks words with "Again" ratings or lapses', () => {
    expect(weakWordsSummary(syntheticBackup(), { days: 14, limit: 20 }, ctx)).toEqual({
      ok: true,
      value: {
        backupFile: 'synthetic.json',
        exportedAt: expect.any(String) as unknown,
        days: 14,
        words: [
          {
            hanzi: '面条',
            pinyin: 'miàntiáo',
            meaning: 'noodles',
            again: 1,
            ratings: 1,
            lapses: 2,
          },
        ],
        moreWords: 0,
      },
    });
  });

  it('respects the deck, the window and the limit', () => {
    const backup = syntheticBackup();
    const hsk = weakWordsSummary(backup, { deckId: 'd-hsk1', days: 14, limit: 20 }, ctx);
    expect(hsk.ok && hsk.value).toMatchObject({ words: [] });
    const capped = weakWordsSummary(backup, { days: 1, limit: 1 }, ctx);
    expect(capped.ok && capped.value).toMatchObject({ words: [{ again: 1 }], moreWords: 0 });
    const none = weakWordsSummary(backup, { days: 14, limit: 0 }, ctx);
    expect(none.ok && none.value).toMatchObject({ words: [], moreWords: 1 });
    expect(weakWordsSummary(backup, { deckId: 'nope', days: 1, limit: 1 }, ctx).ok).toBe(false);
  });
});
