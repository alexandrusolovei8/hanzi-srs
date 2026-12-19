import { describe, expect, it } from 'vitest';
import { setupRepos } from '../test-utils/setup.ts';

describe('MetaRepository', () => {
  it('stores, reads and removes typed values', async () => {
    const { repos } = setupRepos();
    expect(await repos.meta.get('lastExportAt')).toBeUndefined();

    await repos.meta.set('lastExportAt', 1_700_000_000_000);
    await repos.meta.set('session', { startedAt: 42 });
    await repos.meta.set('daySettings', { timeZone: 'Europe/Madrid', cutoffHour: 4 });
    expect(await repos.meta.get('lastExportAt')).toBe(1_700_000_000_000);
    expect(await repos.meta.get('session')).toEqual({ startedAt: 42 });
    expect(await repos.meta.get('daySettings')).toEqual({
      timeZone: 'Europe/Madrid',
      cutoffHour: 4,
    });

    await repos.meta.remove('session');
    expect(await repos.meta.get('session')).toBeUndefined();
  });

  it('reads invalid stored values as absent, so callers fall back to defaults', async () => {
    const { repos, db } = setupRepos();
    await db.meta.bulkPut([
      { key: 'lastExportAt', value: 'yesterday' },
      { key: 'session', value: { startedAt: -1 } },
      { key: 'daySettings', value: { timeZone: 'Nowhere/City', cutoffHour: 4 } },
    ]);
    expect(await repos.meta.get('lastExportAt')).toBeUndefined();
    expect(await repos.meta.get('session')).toBeUndefined();
    expect(await repos.meta.get('daySettings')).toBeUndefined();

    await db.meta.bulkPut([
      { key: 'session', value: null },
      { key: 'daySettings', value: { timeZone: 'UTC', cutoffHour: '4' } },
      { key: 'topic', value: { deckId: '' } },
    ]);
    expect(await repos.meta.get('session')).toBeUndefined();
    expect(await repos.meta.get('daySettings')).toBeUndefined();
    expect(await repos.meta.get('topic')).toBeUndefined();

    await db.meta.put({ key: 'topic', value: 'deck-1' });
    expect(await repos.meta.get('topic')).toBeUndefined();
    await db.meta.put({ key: 'topic', value: { deckId: 'deck-1' } });
    expect(await repos.meta.get('topic')).toEqual({ deckId: 'deck-1' }); // earlier versions
    for (const value of [{ deckIds: [] }, { deckIds: ['deck-1', ''] }, { deckIds: 'deck-1' }]) {
      await db.meta.put({ key: 'topic', value });
      expect(await repos.meta.get('topic')).toBeUndefined();
    }
    await db.meta.put({ key: 'topic', value: { deckIds: ['deck-1', 'deck-2'] } });
    expect(await repos.meta.get('topic')).toEqual({ deckIds: ['deck-1', 'deck-2'] });
  });
});
