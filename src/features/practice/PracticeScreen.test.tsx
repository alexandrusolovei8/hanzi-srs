import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CardState } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import PracticeScreen from './PracticeScreen.tsx';

type User = ReturnType<typeof userEvent.setup>;

const word = (hanzi: string, pinyin = '', meaning = ''): ImportCandidate => ({
  hanzi,
  pinyin,
  meaning,
  tags: [],
  provided: { pinyin: true, meaning: true, tags: false },
});

beforeEach(() => {
  // jsdom has no canvas 2D context; the writing canvas draws nothing in these tests.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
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

/** Marks every recognition card as seen, so its word can be written. */
async function seeAll(repos: Repositories) {
  for (const card of await repos.cards.listActive()) {
    if (card.kind === 'recognition') {
      unwrap(await repos.cards.updateSchedule(card.id, { state: CardState.Review }));
    }
  }
}

function renderScreen(repos: Repositories) {
  const onHome = vi.fn();
  // 0.999 keeps the loaded order: the tests read the card on screen instead of assuming one.
  render(<PracticeScreen practice={repos.practice} onHome={onHome} random={() => 0.999} />);
  return { onHome, user: userEvent.setup() };
}

async function start(user: User, mode: 'Recognition' | 'Writing' = 'Recognition') {
  await user.click(await screen.findByRole('button', { name: mode }));
}

/** The hanzi on the recognition card currently shown. */
async function currentHanzi(): Promise<string> {
  await screen.findByRole('button', { name: 'Show answer' });
  const shown = document.querySelector('p[lang="zh-Hans"]');
  return shown?.textContent ?? '';
}

async function answer(user: User, label: string) {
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

describe('PracticeScreen — recognition', () => {
  it('shows a card, reveals pinyin and meaning, and moves on after a rating', async () => {
    const ctx = await setup([word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')]);
    const { user } = renderScreen(ctx.repos);
    await start(user);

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
    await start(user);
    const first = await currentHanzi();

    await answer(user, 'Again');
    const second = await currentHanzi();
    expect(second).not.toBe(first);
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();
    await answer(user, 'Easy');
    expect(await currentHanzi()).toBe(first);
  });

  it('ends the batch with a summary, and offers another batch, another mode or going home', async () => {
    const ctx = await setup([word('一'), word('二')]);
    const { user, onHome } = renderScreen(ctx.repos);
    await start(user);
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

    // Nothing answered in this batch: Finish goes back to the choice, not to a summary.
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(
      await screen.findByRole('heading', { name: 'What do you want to practise?' }),
    ).toBeInTheDocument();
    expect(onHome).not.toHaveBeenCalled();
  });

  it('the summary is a valid description list: only div groups, each with one dt and one dd', async () => {
    const ctx = await setup([word('一')]);
    const { user } = renderScreen(ctx.repos);
    await start(user);
    await answer(user, 'Good');

    const list = await screen.findByLabelText('Practice summary');
    const children = [...list.children];
    expect(children.map((c) => c.tagName)).toEqual(Array(children.length).fill('DIV'));
    for (const group of children) {
      expect([...group.children].map((c) => c.tagName)).toEqual(['DT', 'DD']);
    }
  });

  it('"Finish" is always there, so an all-"Again" batch can be stopped', async () => {
    const ctx = await setup([word('一')]);
    const { user, onHome } = renderScreen(ctx.repos);
    await start(user);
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
    await start(user);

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
    const { user } = renderScreen(ctx.repos);
    expect(await screen.findByText('Topic: Food')).toBeInTheDocument();
    await start(user);

    expect(await currentHanzi()).toBe('米');
    expect(screen.getByLabelText('1 left')).toBeInTheDocument();
  });

  it('says there is nothing to practise when the topic has no words', async () => {
    const ctx = await setup([]);
    const { user, onHome } = renderScreen(ctx.repos);
    expect(await screen.findByRole('heading', { name: 'Nothing to practise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recognition' })).not.toBeInTheDocument();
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
    await start(user);
    expect(await currentHanzi()).toBe('一');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a double tap on a rating answers the card only once', async () => {
    const ctx = await setup([word('一'), word('二'), word('三')]);
    const { user } = renderScreen(ctx.repos);
    await start(user);
    await currentHanzi();
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.dblClick(screen.getByRole('button', { name: 'Good' }));
    // Both clicks target the same rating; only the first one answers.
    expect(screen.getByLabelText('2 left')).toBeInTheDocument();
  });
});

describe('PracticeScreen — choosing a mode', () => {
  it('shows how many cards each mode has, and disables Writing when there is nothing to write', async () => {
    const ctx = await setup([word('你好', 'nǐ hǎo', 'hello'), word('米')]);
    const { user } = renderScreen(ctx.repos);

    const writing = await screen.findByRole('button', { name: 'Writing' });
    expect(screen.getByRole('button', { name: 'Recognition' })).toHaveAccessibleDescription(
      /^2 cards: see the hanzi/u,
    );
    expect(writing).toBeDisabled(); // nothing seen in review yet
    expect(writing).toHaveAccessibleDescription(/^No words to write yet/u);

    await seeAll(ctx.repos);
    await user.click(screen.getByRole('button', { name: 'Recognition' }));
    await answer(user, 'Good');
    await answer(user, 'Good');
    await user.click(await screen.findByRole('button', { name: 'Change mode' }));
    // The counts were read when the screen opened; reopening it would show 1 word to write.
    expect(await screen.findByRole('button', { name: 'Recognition' })).toBeEnabled();
  });
});

describe('PracticeScreen — writing', () => {
  it('asks for the hanzi from pinyin and meaning, then reveals it above the locked drawing', async () => {
    const ctx = await setup([
      word('你好', 'nǐ hǎo', 'hello'),
      word('米', 'mǐ', ''), // no meaning: never written
    ]);
    await seeAll(ctx.repos);
    const { user } = renderScreen(ctx.repos);
    const writing = await screen.findByRole('button', { name: 'Writing' });
    expect(writing).toHaveAccessibleDescription(/^1 word: see pinyin and meaning/u);
    await start(user, 'Writing');

    expect(await screen.findByText('Write the word')).toBeInTheDocument();
    expect(screen.getByText('nǐ hǎo')).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.queryByText('你好')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Your drawing: 0 strokes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo stroke' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByText('你好')).toHaveAttribute('lang', 'zh-Hans');
    expect(screen.queryByText('Write the word')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Your drawing/u })).toBeInTheDocument(); // kept
    expect(screen.queryByRole('button', { name: 'Undo stroke' })).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Answer: 你好');

    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByRole('heading', { name: 'Practice finished' })).toBeInTheDocument();
  });

  it('a card that comes straight back after "Again" starts with a blank canvas', async () => {
    const ctx = await setup([word('一', 'yī', 'one')]); // a batch of one card
    await seeAll(ctx.repos);
    const { user } = renderScreen(ctx.repos);
    await start(user, 'Writing');

    const canvas = await screen.findByRole('img', { name: /^Your drawing/u });
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 1, clientY: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'touch', clientX: 1, clientY: 1 });
    expect(canvas).toHaveAccessibleName('Your drawing: 1 stroke');

    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Again' })); // the same card again
    expect(await screen.findByText('Write the word')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Your drawing/u })).toHaveAccessibleName(
      'Your drawing: 0 strokes',
    );
  });

  it('starts every writing card with a blank canvas', async () => {
    const ctx = await setup([word('一', 'yī', 'one'), word('二', 'èr', 'two')]);
    await seeAll(ctx.repos);
    const before = await snapshot(ctx);
    const { user } = renderScreen(ctx.repos);
    await start(user, 'Writing');

    const canvas = await screen.findByRole('img', { name: /^Your drawing/u });
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    await user.click(screen.getByRole('button', { name: 'Again' }));
    expect(await screen.findByRole('img', { name: /^Your drawing/u })).not.toBe(canvas);
    expect(await snapshot(ctx)).toEqual(before); // writing practice saves nothing either
  });
});
