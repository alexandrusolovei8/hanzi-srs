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
    expect(await repos.topic.get()).toBeUndefined();

    unwrap(await repos.topic.set(decks[1]?.id));
    expect(await repos.topic.get()).toEqual(decks[1]);

    unwrap(await repos.topic.set(undefined));
    expect(await repos.topic.get()).toBeUndefined();
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('refuses a deck that does not exist or was deleted, keeping the current topic', async () => {
    const { repos, decks } = await withDecks('HSK 1', 'Food');
    const [hsk, food] = decks;
    if (!hsk || !food) throw new Error('setup');
    unwrap(await repos.topic.set(hsk.id));
    unwrap(await repos.decks.softDelete(food.id));

    expect(await repos.topic.set('missing')).toEqual({
      ok: false,
      error: { kind: 'not-found', id: 'missing' },
    });
    expect(await repos.topic.set(food.id)).toEqual({
      ok: false,
      error: { kind: 'not-found', id: food.id },
    });
    expect(await repos.topic.get()).toEqual(hsk);
  });

  it('falls back to "All decks" when the selected deck is deleted, and forgets it', async () => {
    const { repos, decks } = await withDecks('HSK 1');
    const [deck] = decks;
    if (!deck) throw new Error('setup');
    unwrap(await repos.topic.set(deck.id));
    unwrap(await repos.decks.softDelete(deck.id));

    expect(await repos.topic.get()).toBeUndefined();
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('falls back to "All decks" after restoring a backup without the selected deck', async () => {
    const { repos, decks } = await withDecks('HSK 1');
    const backup = await repos.backup.createFile('UTC'); // only HSK 1
    const food = unwrap(await repos.decks.create('Food'));
    unwrap(await repos.topic.set(food.id));

    unwrap(await repos.backup.restore(backup.json));

    expect(await repos.decks.list()).toEqual(decks);
    expect(await repos.topic.get()).toBeUndefined();
    expect(await repos.meta.get('topic')).toBeUndefined();
  });

  it('does not reselect a forgotten deck when a later restore brings it back', async () => {
    const { repos, decks } = await withDecks('HSK 1');
    const [deck] = decks;
    if (!deck) throw new Error('setup');
    const withDeck = await repos.backup.createFile('UTC');
    unwrap(await repos.topic.set(deck.id));

    unwrap(await repos.decks.softDelete(deck.id));
    expect(await repos.topic.get()).toBeUndefined(); // forgotten here
    unwrap(await repos.backup.restore(withDeck.json)); // the deck exists again

    expect(await repos.topic.get()).toBeUndefined();
  });
});
