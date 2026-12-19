import { describe, expect, it } from 'vitest';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

async function withDecks(...names: string[]) {
  const app = setupRepos();
  const decks = [];
  for (const name of names) decks.push(unwrap(await app.repos.decks.create(name)));
  return { ...app, decks };
}

describe('TopicRepository', () => {
  it('defaults to "All decks" and stores the selected deck', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food');
    const [, food] = decks;
    if (!food) throw new Error('setup');
    expect(await repos.topic.get()).toEqual([]);

    unwrap(await repos.topic.set([food.id]));
    expect(await repos.topic.get()).toEqual([food]);

    unwrap(await repos.topic.set([]));
    expect(await repos.topic.get()).toEqual([]);
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('stores several decks, in the order given, ignoring duplicates', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food', 'Colours');
    const [hsk, , colours] = decks;
    if (!hsk || !colours) throw new Error('setup');

    unwrap(await repos.topic.set([colours.id, hsk.id, colours.id]));

    expect(await repos.topic.get()).toEqual([colours, hsk]);
    expect(await repos.meta.get('topic')).toEqual({ deckIds: [colours.id, hsk.id] });
  });

  it('reads a topic stored with the single-deck format of earlier versions', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food');
    const [, food] = decks;
    if (!food) throw new Error('setup');
    await repos.meta.set('topic', { deckId: food.id });

    expect(await repos.topic.get()).toEqual([food]);
  });

  it('refuses a deck that does not exist or was deleted, keeping the current topic', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food');
    const [hsk, food] = decks;
    if (!hsk || !food) throw new Error('setup');
    unwrap(await repos.topic.set([hsk.id]));
    unwrap(await repos.decks.softDelete(food.id));

    expect(await repos.topic.set([hsk.id, 'missing'])).toEqual({
      ok: false,
      error: { kind: 'not-found', id: 'missing' },
    });
    expect(await repos.topic.set([food.id])).toEqual({
      ok: false,
      error: { kind: 'not-found', id: food.id },
    });
    expect(await repos.topic.get()).toEqual([hsk]);
  });

  it('drops a deleted deck from the topic and keeps the others', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food', 'Colours');
    const [hsk, food, colours] = decks;
    if (!hsk || !food || !colours) throw new Error('setup');
    unwrap(await repos.topic.set([hsk.id, food.id, colours.id]));
    unwrap(await repos.decks.softDelete(food.id));

    expect(await repos.topic.get()).toEqual([hsk, colours]);
    expect(await repos.meta.get('topic')).toEqual({ deckIds: [hsk.id, colours.id] });
  });

  it('falls back to "All decks" when every selected deck is deleted, and forgets them', async () => {
    const { repos, decks } = await withDecks('HSK 1');
    const [deck] = decks;
    if (!deck) throw new Error('setup');
    unwrap(await repos.topic.set([deck.id]));
    unwrap(await repos.decks.softDelete(deck.id));

    expect(await repos.topic.get()).toEqual([]);
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('falls back to "All decks" after restoring a backup without the selected deck', async () => {
    const { repos, decks } = await withDecks('HSK 1');
    const backup = await repos.backup.createFile('UTC'); // only HSK 1
    const food = unwrap(await repos.decks.create('Food'));
    unwrap(await repos.topic.set([food.id]));

    unwrap(await repos.backup.restore(backup.json));

    expect(await repos.decks.list()).toEqual(decks);
    expect(await repos.topic.get()).toEqual([]);
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('does not reselect a forgotten deck when a later restore brings it back', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food');
    const [hsk, food] = decks;
    if (!hsk || !food) throw new Error('setup');
    const withDeck = await repos.backup.createFile('UTC');
    unwrap(await repos.topic.set([hsk.id, food.id]));

    unwrap(await repos.decks.softDelete(food.id));
    expect(await repos.topic.get()).toEqual([hsk]); // Food forgotten here
    unwrap(await repos.backup.restore(withDeck.json)); // Food exists again

    expect((await repos.topic.get()).map((d) => d.id)).toEqual([hsk.id]);
  });
});
