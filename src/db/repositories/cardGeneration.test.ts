import { describe, expect, it } from 'vitest';
import { CardState, type Card } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { fakeDeps as deps0 } from '../../domain/test-utils/fakes.ts';
import { generateMissingCards } from './cardGeneration.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

async function deckWithWords(...hanzi: (string | { hanzi: string; tags: string[] })[]) {
  const ctx = setupRepos();
  const deck = unwrap(await ctx.repos.decks.create('HSK 1'));
  const words = [];
  for (const h of hanzi) {
    const { hanzi: text, tags } = typeof h === 'string' ? { hanzi: h, tags: [] } : h;
    words.push(
      unwrap(
        await ctx.repos.words.add({
          deckId: deck.id,
          hanzi: text,
          pinyin: '',
          meaning: '',
          meaningSource: 'user',
          tags,
        }),
      ).word,
    );
  }
  return { ...ctx, deck, words };
}

const kinds = (cards: readonly Card[], wordId: string) =>
  cards
    .filter((c) => c.wordId === wordId)
    .map((c) => c.kind)
    .sort();

describe('generateMissingCards (decision D6, M5 production cards)', () => {
  it('creates a New recognition and a New production card, due now, for each drawable word', async () => {
    const { repos, words, deps } = await deckWithWords('你好', '谢谢');
    expect(await repos.cards.generateMissing()).toBe(4);

    const cards = await repos.cards.listActive();
    for (const w of words) expect(kinds(cards, w.id)).toEqual(['production', 'recognition']);
    for (const c of cards) {
      expect(c).toMatchObject({ state: CardState.New, reps: 0, lapses: 0 });
      expect(c.dueAt).toBe(deps.clock.now());
    }
  });

  it('gives words that are not drawable a recognition card only', async () => {
    const { repos, words } = await deckWithWords(
      '中华人民共和国', // 7 characters
      'T恤', // not all Han
      { hanzi: '我是学生', tags: ['Sentence'] }, // excluded tag, any case
      { hanzi: '氵', tags: ['morpheme'] },
      { hanzi: '电脑', tags: ['HSK1'] },
    );
    await repos.cards.generateMissing();
    const cards = await repos.cards.listActive();
    expect(words.map((w) => kinds(cards, w.id))).toEqual([
      ['recognition'],
      ['recognition'],
      ['recognition'],
      ['recognition'],
      ['production', 'recognition'],
    ]);
  });

  it('adds the production card to words from before M5 that only have a recognition card', async () => {
    const { repos, words, db } = await deckWithWords('你好');
    const [word] = words;
    if (!word) throw new Error('setup');
    await generateMissingCards(db, deps0(), ['recognition']); // as before M5
    const [recognition] = await repos.cards.listActive();

    expect(await repos.cards.generateMissing()).toBe(1);
    expect(kinds(await repos.cards.listActive(), word.id)).toEqual(['production', 'recognition']);
    expect(await db.cards.get(recognition?.id ?? '')).toEqual(recognition); // untouched
  });

  it('keeps the production card of a word that stops being drawable (the queue skips it)', async () => {
    const { repos, words } = await deckWithWords('你好');
    const [word] = words;
    if (!word) throw new Error('setup');
    await repos.cards.generateMissing();
    unwrap(await repos.words.update(word.id, { tags: ['sentence'] }));

    expect(await repos.cards.generateMissing()).toBe(0);
    expect(kinds(await repos.cards.listActive(), word.id)).toEqual(['production', 'recognition']);
  });

  it('is idempotent: running it twice creates no duplicates', async () => {
    const { repos } = await deckWithWords('你好', '谢谢');
    await repos.cards.generateMissing();
    expect(await repos.cards.generateMissing()).toBe(0);
    expect(await repos.cards.listActive()).toHaveLength(4);
  });

  it('skips deleted words, and restoring a word brings back its old card instead of a new one', async () => {
    const { repos, deck, words, db } = await deckWithWords('你好', '谢谢');
    const [nihao, xiexie] = words;
    if (!nihao || !xiexie) throw new Error('setup');
    await repos.cards.generateMissing();
    const oldCards = await repos.cards.listByWord(nihao.id);

    unwrap(await repos.words.softDelete(nihao.id));
    expect(await repos.cards.generateMissing()).toBe(0);
    expect(new Set((await repos.cards.listActive()).map((c) => c.wordId))).toEqual(
      new Set([xiexie.id]),
    );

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
    expect((await repos.cards.listByWord(nihao.id)).map((c) => c.id).sort()).toEqual(
      oldCards.map((c) => c.id).sort(),
    );
    expect(await db.cards.count()).toBe(4);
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
    expect(await repos.cards.listActive()).toHaveLength(4); // recognition + production each

    unwrap(
      await repos.imports.commit(
        { kind: 'existing', deckId: summary.deckId },
        [candidate('你好')],
        {
          updateChanged: false,
        },
      ),
    );
    expect(await repos.cards.listActive()).toHaveLength(4);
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
