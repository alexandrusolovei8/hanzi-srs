import { describe, expect, it } from 'vitest';
import { fakeDeps } from '../domain/test-utils/fakes.ts';
import { makeCard } from '../domain/test-utils/fixtures.ts';
import { DB_VERSIONS } from './schema.ts';
import { createTestDb } from './test-utils/testDb.ts';

describe('IndexedDB migration v1 -> v2 (shipped M2 data opened by M4a)', () => {
  it('keeps every row, adds the [wordId+kind] index and an empty meta table', async () => {
    const v1 = DB_VERSIONS.filter((v) => v.version === 1);
    const old = createTestDb({ versions: v1 });
    const deps = fakeDeps();
    const deck = { id: 'd1', name: 'HSK', createdAt: 1, updatedAt: 1 };
    const word = {
      id: 'w1',
      deckId: 'd1',
      hanzi: '你好',
      pinyin: 'nǐ hǎo',
      meaning: 'hello',
      meaningSource: 'user' as const,
      tags: [],
      createdAt: 1,
      updatedAt: 1,
    };
    const card = makeCard(deps, 'w1');
    await old.db.decks.add(deck);
    await old.db.words.add(word);
    await old.db.cards.add(card);
    expect(old.db.verno).toBe(1);
    old.db.close();

    const { db } = createTestDb({ indexedDB: old.indexedDB });
    await db.open();
    expect(db.verno).toBe(2);
    expect(await db.decks.toArray()).toEqual([deck]);
    expect(await db.words.toArray()).toEqual([word]);
    expect(await db.cards.toArray()).toEqual([card]);
    expect(await db.cards.where('[wordId+kind]').equals(['w1', 'recognition']).count()).toBe(1);
    expect(await db.meta.count()).toBe(0);
    db.close();
  });
});
