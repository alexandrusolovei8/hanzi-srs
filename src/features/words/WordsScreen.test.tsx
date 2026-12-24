import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import WordsScreen from './WordsScreen.tsx';

async function setup() {
  const ctx = setupRepos();
  const add = async (deck: string, words: [string, string, string][]) => {
    unwrap(
      await ctx.repos.imports.commit(
        { kind: 'new', name: deck },
        words.map(([hanzi, pinyin, meaning]) => ({
          hanzi,
          pinyin,
          meaning,
          tags: [],
          provided: { pinyin: true, meaning: true, tags: false },
        })),
        { updateChanged: false },
      ),
    );
  };
  await add('Food', [
    ['米饭', 'mǐfàn', 'cooked rice'],
    ['茶', 'chá', ''],
  ]);
  await add('HSK 1', [['你好', 'nǐ hǎo', 'hello']]);
  return ctx;
}

async function renderScreen(ctx: Awaited<ReturnType<typeof setup>>) {
  const onClose = vi.fn();
  render(<WordsScreen repos={ctx.repos} onClose={onClose} />);
  await screen.findByRole('list', { name: 'Words' });
  return { onClose, user: userEvent.setup() };
}

const rows = () =>
  within(screen.getByRole('list', { name: 'Words' }))
    .queryAllByRole('button', { name: /^Edit / })
    .map((b) => b.getAttribute('aria-label'));

const activeHanzi = async (ctx: Awaited<ReturnType<typeof setup>>) =>
  (await ctx.db.words.toArray())
    .filter((w) => w.deletedAt === undefined)
    .map((w) => w.hanzi)
    .sort();

describe('WordsScreen — browsing', () => {
  it('lists every word, narrows by deck and searches without tones', async () => {
    const { user } = await renderScreen(await setup());
    expect(screen.getByText('3 words')).toBeInTheDocument();
    expect(rows()).toEqual(['Edit 米饭', 'Edit 茶', 'Edit 你好']);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Deck' }), 'Food');
    expect(rows()).toEqual(['Edit 米饭', 'Edit 茶']);

    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'mifan');
    expect(rows()).toEqual(['Edit 米饭']);
    expect(screen.getByText('1 of 2 words match')).toBeInTheDocument();
  });

  it('draws long lists a page at a time', async () => {
    const ctx = setupRepos();
    const deck = unwrap(await ctx.repos.decks.create('Big'));
    for (let i = 0; i < 60; i++) {
      unwrap(
        await ctx.repos.words.add({
          deckId: deck.id,
          hanzi: String.fromCodePoint(0x4e00 + i),
          pinyin: '',
          meaning: '',
          meaningSource: 'user',
        }),
      );
    }
    const { user } = await renderScreen(ctx);
    expect(rows()).toHaveLength(50);
    await user.click(screen.getByRole('button', { name: 'Show more (10 left)' }));
    expect(rows()).toHaveLength(60);
  });

  it('says so when there are no decks', async () => {
    render(<WordsScreen repos={setupRepos().repos} onClose={vi.fn()} />);
    expect(await screen.findByText(/No decks yet/)).toBeInTheDocument();
  });

  it('says when the words cannot be read, and tries again', async () => {
    const ctx = await setup();
    vi.spyOn(ctx.repos.decks, 'list').mockRejectedValueOnce(new Error('VersionError'));
    render(<WordsScreen repos={ctx.repos} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Words' })).toBeInTheDocument();
  });
});

describe('WordsScreen — editing a word', () => {
  it('saves the changes, adding the writing card the new meaning makes possible', async () => {
    const ctx = await setup();
    const tea = (await ctx.db.words.toArray()).find((w) => w.hanzi === '茶');
    const cardsBefore = await ctx.repos.cards.listByWord(tea?.id ?? '');
    const { user } = await renderScreen(ctx);

    await user.click(screen.getByRole('button', { name: 'Edit 茶' }));
    await user.type(screen.getByRole('textbox', { name: 'Meaning' }), 'tea');
    await user.clear(screen.getByRole('textbox', { name: 'Hanzi' }));
    await user.type(screen.getByRole('textbox', { name: 'Hanzi' }), '绿茶');
    await user.clear(screen.getByRole('textbox', { name: 'Pinyin' }));
    await user.type(screen.getByRole('textbox', { name: 'Pinyin' }), 'lǜchá');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Edit 绿茶' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(await ctx.repos.words.getActive(tea?.id ?? '')).toMatchObject({
      hanzi: '绿茶',
      pinyin: 'lǜchá',
      meaning: 'tea',
      meaningSource: 'user',
    });
    expect((await ctx.repos.characters.list()).map((c) => c.hanzi)).toContain('绿');
    expect((await ctx.repos.cards.listByWord(tea?.id ?? '')).length).toBeGreaterThanOrEqual(
      cardsBefore.length,
    );
  });

  it.each([
    ['', 'Hanzi is required'],
    ['米饭', 'already has a word'],
  ])('refuses the hanzi %j and keeps the form open', async (hanzi, message) => {
    const ctx = await setup();
    const { user } = await renderScreen(ctx);
    await user.click(screen.getByRole('button', { name: 'Edit 茶' }));
    await user.clear(screen.getByRole('textbox', { name: 'Hanzi' }));
    if (hanzi) await user.type(screen.getByRole('textbox', { name: 'Hanzi' }), hanzi);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('textbox', { name: 'Hanzi' })).toHaveValue(hanzi);
    expect(await activeHanzi(ctx)).toContain('茶');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit 茶' })).toBeInTheDocument();
  });

  it('shows an alert, and is not stuck busy, when saving throws', async () => {
    const ctx = await setup();
    vi.spyOn(ctx.repos.words, 'update').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const { user } = await renderScreen(ctx);
    await user.click(screen.getByRole('button', { name: 'Edit 茶' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('deletes a word only after confirming', async () => {
    const ctx = await setup();
    const { user } = await renderScreen(ctx);
    await user.click(screen.getByRole('button', { name: 'Edit 茶' }));
    await user.click(screen.getByRole('button', { name: 'Delete word' }));
    expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(await activeHanzi(ctx)).toContain('茶');

    await user.click(screen.getByRole('button', { name: 'Delete word' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(rows()).toEqual(['Edit 米饭', 'Edit 你好']);
    });
    expect(await activeHanzi(ctx)).toEqual(['你好', '米饭'].sort());
    expect((await ctx.repos.characters.list()).map((c) => c.hanzi)).not.toContain('茶');
  });
});

describe('WordsScreen — deleting a deck', () => {
  it('deletes the deck and its words after confirming, and shows all decks again', async () => {
    const ctx = await setup();
    const { user } = await renderScreen(ctx);
    expect(screen.queryByRole('button', { name: 'Delete this deck…' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Deck' }), 'Food');
    await user.click(screen.getByRole('button', { name: 'Delete this deck…' }));
    expect(screen.getByText('Delete the deck "Food" and its 2 words?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(await ctx.repos.decks.list()).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Delete this deck…' }));
    await user.click(screen.getByRole('button', { name: 'Delete deck' }));
    await waitFor(() => {
      expect(rows()).toEqual(['Edit 你好']);
    });
    expect((await ctx.repos.decks.list()).map((d) => d.name)).toEqual(['HSK 1']);
    expect(screen.getByRole('combobox', { name: 'Deck' })).toHaveValue('');
  });

  it('says so when the deck was already deleted elsewhere', async () => {
    const ctx = await setup();
    const { user } = await renderScreen(ctx);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Deck' }), 'Food');
    const food = (await ctx.repos.decks.list()).find((d) => d.name === 'Food');
    unwrap(await ctx.repos.decks.softDelete(food?.id ?? ''));
    await user.click(screen.getByRole('button', { name: 'Delete this deck…' }));
    await user.click(screen.getByRole('button', { name: 'Delete deck' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer exists');
  });
});
