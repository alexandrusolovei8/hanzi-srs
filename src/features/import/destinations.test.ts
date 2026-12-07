import { describe, expect, it } from 'vitest';
import { deckNameForFile, FALLBACK_DECK_NAME, planDeckGroups } from './destinations.ts';

describe('deckNameForFile', () => {
  it('drops the extension and the suffix of repeated names', () => {
    expect(deckNameForFile('HSK 1.csv')).toBe('HSK 1');
    expect(deckNameForFile('lesson.v2.tsv')).toBe('lesson.v2');
    expect(deckNameForFile('lesson.csv (2)')).toBe('lesson');
    expect(deckNameForFile('notes (2).csv')).toBe('notes (2)');
  });

  it('falls back to a fixed name and respects the deck name limit', () => {
    expect(deckNameForFile('.csv')).toBe(FALLBACK_DECK_NAME);
    expect(deckNameForFile(`${'a'.repeat(150)}.csv`)).toHaveLength(100);
  });
});

describe('planDeckGroups', () => {
  const decks = [{ id: 'd1', name: 'HSK 1' }];

  it('puts every file in the chosen deck', () => {
    const target = { kind: 'existing', deckId: 'd1' } as const;
    expect(
      planDeckGroups({ kind: 'one-deck', target, deckLabel: 'HSK 1' }, ['a.csv', 'b.csv'], decks),
    ).toEqual([{ target, deckLabel: 'HSK 1', fileNames: ['a.csv', 'b.csv'] }]);
  });

  it('per file: reuses a deck with the same name (any case), otherwise creates one', () => {
    expect(planDeckGroups({ kind: 'deck-per-file' }, ['hsk 1.csv', 'Food.csv'], decks)).toEqual([
      { target: { kind: 'existing', deckId: 'd1' }, deckLabel: 'HSK 1', fileNames: ['hsk 1.csv'] },
      { target: { kind: 'new', name: 'Food' }, deckLabel: 'Food', fileNames: ['Food.csv'] },
    ]);
  });

  it('per file: files with the same deck name share one deck', () => {
    expect(
      planDeckGroups({ kind: 'deck-per-file' }, ['food.csv', 'Food.txt', 'food.csv (2)'], []),
    ).toEqual([
      {
        target: { kind: 'new', name: 'food' },
        deckLabel: 'food',
        fileNames: ['food.csv', 'Food.txt', 'food.csv (2)'],
      },
    ]);
  });
});
