import { describe, expect, it } from 'vitest';
import { CardState } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

async function deckWithWords(...hanzi: string[]) {
  const ctx = setupRepos();
  const deck = unwrap(await ctx.repos.decks.create('HSK 1'));
  const words = [];
  for (const h of hanzi) {
    words.push(
      unwrap(
        await ctx.repos.words.add({
          deckId: deck.id,
          hanzi: h,
          pinyin: '',
          meaning: '',
          meaningSource: 'user',
        }),
      ).word,
    );
  }
  return { ...ctx, deck, words };
}

describe('generateMissingCards (decision D6)', () => {
  it('creates one New recognition card, due now, for each word without one', async () => {
    const { repos, words, deps } = await deckWithWords('你好', '谢谢');
    expect(await repos.cards.generateMissing()).toBe(2);

    const cards = await repos.cards.listActive();
    expect(cards.map((c) => c.wordId).sort()).toEqual(words.map((w) => w.id).sort());
    for (const c of cards) {
      expect(c).toMatchObject({ kind: 'recognition', state: CardState.New, reps: 0, lapses: 0 });
      expect(c.dueAt).toBe(deps.clock.now());
    }
  });

  it('is idempotent: running it twice creates no duplicates', async () => {
    const { repos } = await deckWithWords('你好', '谢谢');
    await repos.cards.generateMissing();
    expect(await repos.cards.generateMissing()).toBe(0);
    expect(await repos.cards.listActive()).toHaveLength(2);
  });

  it('skips deleted words, and restoring a word brings back its old card instead of a new one', async () => {
    const { repos, deck, words, db } = await deckWithWords('你好', '谢谢');
    const [nihao, xiexie] = words;
    if (!nihao || !xiexie) throw new Error('setup');
    await repos.cards.generateMissing();
    const [oldCard] = await repos.cards.listByWord(nihao.id);

    unwrap(await repos.words.softDelete(nihao.id));
    expect(await repos.cards.generateMissing()).toBe(0);
    expect((await repos.cards.listActive()).map((c) => c.wordId)).toEqual([xiexie.id]);

    const restored = unwrap(
      await repos.words.add({
        deckId: deck.id,
        hanzi: '你好',
        pinyin: '',
        meaning: '',
        meaningSource: 'user',
      }),
    );
    expect(restored.restored).toBe(true);
    expect(await repos.cards.generateMissing()).toBe(0);
    expect(await repos.cards.listByWord(nihao.id)).toEqual([
      expect.objectContaining({ id: oldCard?.id }),
    ]);
    expect(await db.cards.count()).toBe(2);
  });

  it('never generates cards for a word deleted before it ever had one', async () => {
    const { repos, words } = await deckWithWords('你好');
    unwrap(await repos.words.softDelete(words[0]?.id ?? ''));
    expect(await repos.cards.generateMissing()).toBe(0);
  });
});

describe('import commit generates cards in the same transaction', () => {
  const candidate = (hanzi: string): ImportCandidate => ({
    hanzi,
    pinyin: '',
    meaning: '',
    tags: [],
    provided: { pinyin: false, meaning: false, tags: false },
  });

  it('every imported word has its card right after the commit; re-import adds none', async () => {
    const { repos } = setupRepos();
    const summary = unwrap(
      await repos.imports.commit(
        { kind: 'new', name: 'Lesson 1' },
        [candidate('你好'), candidate('朋友')],
        { updateChanged: false },
      ),
    );
    expect(await repos.cards.listActive()).toHaveLength(2);

    unwrap(
      await repos.imports.commit(
        { kind: 'existing', deckId: summary.deckId },
        [candidate('你好')],
        {
          updateChanged: false,
        },
      ),
    );
    expect(await repos.cards.listActive()).toHaveLength(2);
  });

  it('a failed import writes no cards (rolled back with the words)', async () => {
    const { repos, db } = setupRepos();
    const result = await repos.imports.commit(
      { kind: 'new', name: 'Lesson 1' },
      [candidate('你好'), candidate('')], // empty hanzi fails validation halfway
      { updateChanged: false },
    );
    expect(result.ok).toBe(false);
    expect(await db.words.count()).toBe(0);
    expect(await db.cards.count()).toBe(0);
  });
});
