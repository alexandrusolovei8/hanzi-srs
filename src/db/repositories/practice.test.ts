import { describe, expect, it } from 'vitest';
import { CardState } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { makeCard } from '../../domain/test-utils/fixtures.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

async function appWithTwoDecks() {
  const app = setupRepos();
  const commit = async (name: string, hanzi: string[]) =>
    unwrap(
      await app.repos.imports.commit({ kind: 'new', name }, hanzi.map(candidate), {
        updateChanged: false,
      }),
    ).deckId;
  const hskId = await commit('HSK 1', ['一', '二']);
  const foodId = await commit('Food', ['米']);
  return { ...app, hskId, foodId };
}

const hanzi = (deck: { items: readonly { word: { hanzi: string } }[] }) =>
  deck.items.map((i) => i.word.hanzi).sort();

describe('PracticeRepository.load — production (writing)', () => {
  it('offers words that can be produced once their recognition card has left New', async () => {
    const app = setupRepos();
    unwrap(
      await app.repos.imports.commit(
        { kind: 'new', name: 'HSK 1' },
        [
          { ...candidate('你好'), meaning: 'hello' },
          { ...candidate('谢谢'), meaning: 'thanks' },
          candidate('米'), // no meaning
        ],
        { updateChanged: false },
      ),
    );
    expect((await app.repos.practice.load('production')).items).toEqual([]); // all New

    for (const card of await app.repos.cards.listActive()) {
      if (card.kind === 'recognition') {
        unwrap(await app.repos.cards.updateSchedule(card.id, { state: CardState.Review }));
      }
    }
    const items = (await app.repos.practice.load('production')).items;
    expect(items.map((i) => i.word.hanzi).sort()).toEqual(['你好', '谢谢'].sort());
    expect(items.every((i) => i.card.kind === 'production')).toBe(true);
  });
});

describe('PracticeRepository.load', () => {
  it('returns every recognition card of every deck with its word, New cards included', async () => {
    const { repos } = await appWithTwoDecks();
    const deck = await repos.practice.load();
    expect(deck.topic).toBeUndefined();
    expect(hanzi(deck)).toEqual(['一', '二', '米'].sort());
    for (const { card, word } of deck.items) expect(card.wordId).toBe(word.id);
  });

  it('is limited to the selected topic', async () => {
    const { repos, foodId } = await appWithTwoDecks();
    unwrap(await repos.topic.set(foodId));
    const deck = await repos.practice.load();
    expect(deck.topic?.name).toBe('Food');
    expect(hanzi(deck)).toEqual(['米']);
  });

  it('reads a deleted topic as all decks without writing anything', async () => {
    const { repos, foodId } = await appWithTwoDecks();
    unwrap(await repos.topic.set(foodId));
    unwrap(await repos.decks.softDelete(foodId));
    const deck = await repos.practice.load();
    expect(deck.topic).toBeUndefined();
    expect(hanzi(deck)).toEqual(['一', '二'].sort());
    expect(await repos.meta.get('topic')).toEqual({ deckId: foodId }); // read-only
  });

  it('skips deleted words, deleted cards, other kinds and orphan cards', async () => {
    const { repos, db, deps } = await appWithTwoDecks();
    const [yi] = await repos.words.listByDeck((await repos.decks.list())[1]?.id ?? '');
    if (!yi) throw new Error('setup');
    unwrap(await repos.words.softDelete(yi.id));
    await db.cards.bulkAdd([
      makeCard(deps, 'no-such-word'),
      makeCard(deps, yi.id, 'production'),
      makeCard(deps, yi.id, 'recognition', { deletedAt: 1 }),
    ]);
    expect((await repos.practice.load()).items).toHaveLength(2);
    // 二 and 米 have generated production cards, but no meaning: not practisable.
    expect((await repos.practice.load('production')).items).toEqual([]);
  });
});
