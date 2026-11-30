import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import PracticeScreen from './PracticeScreen.tsx';

const word = (hanzi: string, pinyin = '', meaning = ''): ImportCandidate => ({
  hanzi,
  pinyin,
  meaning,
  tags: [],
  provided: { pinyin: true, meaning: true, tags: false },
});

async function setup(words: ImportCandidate[], deck = 'HSK 1') {
  const ctx = setupRepos();
  if (words.length > 0) {
    unwrap(
      await ctx.repos.imports.commit({ kind: 'new', name: deck }, words, { updateChanged: false }),
    );
  }
  return ctx;
}

function renderScreen(repos: Repositories) {
  const onHome = vi.fn();
  // 0.999 keeps the loaded order: the tests read the card on screen instead of assuming one.
  render(<PracticeScreen practice={repos.practice} onHome={onHome} random={() => 0.999} />);
  return { onHome, user: userEvent.setup() };
}

/** The hanzi on the card currently shown. */
async function currentHanzi(): Promise<string> {
  await screen.findByRole('button', { name: 'Show answer' });
  const shown = document.querySelector('p[lang="zh-Hans"]');
  return shown?.textContent ?? '';
}

async function answer(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(await screen.findByRole('button', { name: 'Show answer' }));
  await user.click(screen.getByRole('button', { name: label }));
}

/** Everything practice must never change. */
async function snapshot(ctx: Awaited<ReturnType<typeof setup>>) {
  return {
    cards: await ctx.db.cards.toArray(),
    logs: await ctx.db.reviewLogs.count(),
    meta: await ctx.db.meta.toArray(),
  };
}

describe('PracticeScreen', () => {
  it('shows a card, reveals pinyin and meaning, and moves on after a rating', async () => {
    const ctx = await setup([word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')]);
    const { user } = renderScreen(ctx.repos);

    const first = await currentHanzi();
    expect(screen.getByText('Practice does not change your review schedule.')).toBeInTheDocument();
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText(first === '你好' ? 'hello' : 'thanks')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(/^Answer: /u);

    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await currentHanzi()).not.toBe(first);
    expect(screen.getByLabelText('1 left')).toBeInTheDocument();
  });

  it('brings a card back at the end of the batch after "Again"', async () => {
    const ctx = await setup([word('一'), word('二')]);
    const { user } = renderScreen(ctx.repos);
    const first = await currentHanzi();

    await answer(user, 'Again');
    const second = await currentHanzi();
    expect(second).not.toBe(first);
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();
    await answer(user, 'Easy');
    expect(await currentHanzi()).toBe(first);
  });

  it('ends the batch with a summary, and offers another batch or going home', async () => {
    const ctx = await setup([word('一'), word('二')]);
    const { user, onHome } = renderScreen(ctx.repos);
    await currentHanzi();
    await answer(user, 'Again');
    await answer(user, 'Hard');
    await answer(user, 'Good');

    expect(await screen.findByRole('heading', { name: 'Practice finished' })).toBeInTheDocument();
    const summary = within(screen.getByLabelText('Practice summary'));
    expect(summary.getByText('Answers').nextElementSibling).toHaveTextContent('3');
    expect(summary.getByText('Again').nextElementSibling).toHaveTextContent('1');
    expect(summary.getByText('Easy').nextElementSibling).toHaveTextContent('0');
    expect(screen.getByText('Nothing was saved.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finish' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Practice 2 more' }));
    expect(await currentHanzi()).not.toBe('');
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(onHome).toHaveBeenCalledOnce(); // nothing answered in this batch: straight home
  });

  it('"Finish" is always there, so an all-"Again" batch can be stopped', async () => {
    const ctx = await setup([word('一')]);
    const { user, onHome } = renderScreen(ctx.repos);
    await currentHanzi();
    for (let i = 0; i < 4; i++) await answer(user, 'Again');
    expect(screen.getByLabelText('1 left')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByRole('heading', { name: 'Practice finished' })).toBeInTheDocument();
    const summary = within(screen.getByLabelText('Practice summary'));
    expect(summary.getByText('Again').nextElementSibling).toHaveTextContent('4');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('never writes: no card update, no ReviewLog, no session, no daily limit', async () => {
    const words = Array.from({ length: 25 }, (_, i) => word(String.fromCodePoint(0x4e00 + i)));
    const ctx = await setup(words);
    const before = await snapshot(ctx);
    const { user } = renderScreen(ctx.repos);

    expect(await currentHanzi()).not.toBe('');
    expect(screen.getByLabelText('20 left')).toBeInTheDocument(); // a batch, not the new-card limit
    for (const label of ['Again', 'Hard', 'Good', 'Easy', 'Easy']) await answer(user, label);
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    await user.click(await screen.findByRole('button', { name: 'Practice 5 more' }));
    await answer(user, 'Good');

    expect(await snapshot(ctx)).toEqual(before);
  });

  it('practises only the selected topic and shows it', async () => {
    const ctx = await setup([word('一')]);
    const food = unwrap(
      await ctx.repos.imports.commit({ kind: 'new', name: 'Food' }, [word('米')], {
        updateChanged: false,
      }),
    );
    unwrap(await ctx.repos.topic.set(food.deckId));
    renderScreen(ctx.repos);

    expect(await currentHanzi()).toBe('米');
    expect(screen.getByText('Topic: Food')).toBeInTheDocument();
    expect(screen.getByLabelText('1 left')).toBeInTheDocument();
  });

  it('says there is nothing to practise when the topic has no words', async () => {
    const ctx = await setup([]);
    const { user, onHome } = renderScreen(ctx.repos);
    expect(await screen.findByRole('heading', { name: 'Nothing to practise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finish' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('shows a load error with a retry', async () => {
    const ctx = await setup([word('一')]);
    vi.spyOn(ctx.repos.practice, 'load').mockRejectedValueOnce(new Error('UnknownError'));
    const { user } = renderScreen(ctx.repos);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The cards could not be loaded from this device.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await currentHanzi()).toBe('一');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a double tap on a rating answers the card only once', async () => {
    const ctx = await setup([word('一'), word('二'), word('三')]);
    const { user } = renderScreen(ctx.repos);
    await currentHanzi();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.dblClick(screen.getByRole('button', { name: 'Good' }));
    // Both clicks target the same rating; only the first one answers.
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();
  });
});
