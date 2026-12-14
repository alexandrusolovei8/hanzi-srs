import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ExerciseBank } from '../../domain/exercises/types.ts';
import type { Random } from '../../domain/practice.ts';
import type { Annotate } from './annotate.ts';
import ExercisesScreen from './ExercisesScreen.tsx';

/** Deterministic pseudo-random source (LCG). */
function seeded(seed = 7): Random {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

/** Every Chinese character gets "py" as pinyin: enough to see the ruby without pinyin-pro. */
const fakeAnnotate: Annotate = (text) =>
  Array.from(text).map((c) =>
    /\p{Script=Han}/u.test(c) ? { text: c, pinyin: 'py' } : { text: c },
  );

const bank: ExerciseBank = {
  lessons: [
    { id: 'a', title: 'Lesson A' },
    { id: 'b', title: 'Lesson B' },
  ],
  vocab: [
    { lesson: 'a', hanzi: '学生', pinyin: 'xuésheng', meaning: 'student' },
    { lesson: 'a', hanzi: '医生', pinyin: 'yīshēng', meaning: 'doctor' },
    { lesson: 'a', hanzi: '老师', pinyin: 'lǎoshī', meaning: 'teacher' },
    { lesson: 'b', hanzi: '书', pinyin: 'shū', meaning: 'book' },
  ],
  fill: [
    {
      id: 'f1',
      lesson: 'a',
      sentences: [
        { text: '你__什么名字？', answer: '叫' },
        { text: '他__哪国人？', answer: '是' },
      ],
    },
  ],
  reorder: [
    { id: 'r1', lesson: 'a', words: ['我', '是', '学生'], end: '。', meaning: 'I am a student.' },
  ],
  dialogue: [
    {
      id: 'd1',
      lesson: 'a',
      lines: [
        { speaker: 'A', text: '你__？' },
        { speaker: 'B', text: '我学习汉语。' },
      ],
      given: '什么',
      answers: ['学习什么', '学什么'],
    },
  ],
};

function renderScreen() {
  const onHome = vi.fn();
  render(<ExercisesScreen onHome={onHome} bank={bank} random={seeded()} annotate={fakeAnnotate} />);
  return { onHome, user: userEvent.setup() };
}

/** Accessible name of a tile under fakeAnnotate: each character followed by its ruby text. */
const ruby = (text: string) =>
  Array.from(text)
    .map((c) => `${c} py`)
    .join(' ');

const kindButton = (zh: string) => screen.getByRole('button', { name: new RegExp(zh) });

describe('ExercisesScreen', () => {
  it('offers the four exam question types with counts, filtered by lesson', async () => {
    const { user, onHome } = renderScreen();
    expect(kindButton('连线')).toHaveTextContent('4 words');
    expect(kindButton('完成对话')).toHaveTextContent('1 items');

    await user.selectOptions(screen.getByLabelText('Lesson'), 'b');
    expect(kindButton('连线')).toHaveTextContent('1 words');
    expect(kindButton('连线')).toBeDisabled(); // one word cannot be matched
    expect(kindButton('选词填空')).toBeDisabled();
    expect(kindButton('连词成句')).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(onHome).toHaveBeenCalled();
  });

  it('matches words with pinyin, counting a missed word, then sums up the round', async () => {
    const { user } = renderScreen();
    await user.selectOptions(screen.getByLabelText('Lesson'), 'a');
    await user.click(kindButton('连线'));
    expect(screen.getByText('1 / 1')).toBeInTheDocument();
    const words = within(screen.getByRole('list', { name: 'Words' }));
    const pinyin = within(screen.getByRole('list', { name: 'Pinyin' }));

    await user.click(words.getByRole('button', { name: '学生' }));
    await user.click(pinyin.getByRole('button', { name: 'yīshēng' }));
    expect(screen.getByText('Not a pair. Try again.')).toBeInTheDocument();

    await user.click(pinyin.getByRole('button', { name: 'xuésheng' })); // pinyin first works too
    await user.click(words.getByRole('button', { name: '学生' }));
    expect(screen.getByText(/学生 xuésheng: right\. student/)).toBeInTheDocument();
    expect(words.getByRole('button', { name: '学生' })).toBeDisabled();

    // Tapping the same tile twice clears the selection.
    await user.click(words.getByRole('button', { name: '医生' }));
    await user.click(words.getByRole('button', { name: '医生' }));
    expect(words.getByRole('button', { name: '医生' })).toHaveAttribute('aria-pressed', 'false');

    for (const [hanzi, py] of [
      ['医生', 'yīshēng'],
      ['老师', 'lǎoshī'],
    ] as const) {
      await user.click(words.getByRole('button', { name: hanzi }));
      await user.click(pinyin.getByRole('button', { name: py }));
    }
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Round complete' })).toBeInTheDocument();
    expect(screen.getByText('2 of 3 right')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Choose another exercise' }));
    expect(kindButton('连线')).toBeInTheDocument();
  });

  it('fills the gaps from the word bank, gives a word back, and marks each sentence', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('选词填空'));
    const bankList = within(screen.getByRole('list', { name: 'Word bank' }));
    const check = screen.getByRole('button', { name: 'Check' });
    expect(check).toBeDisabled();

    // Gap 1 is active first: put the wrong word there, then take it back.
    await user.click(bankList.getByRole('button', { name: ruby('是') }));
    expect(bankList.getByRole('button', { name: ruby('是') })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Gap 1: 是' }));
    expect(bankList.getByRole('button', { name: ruby('是') })).toBeEnabled();

    await user.click(bankList.getByRole('button', { name: ruby('是') }));
    await user.click(bankList.getByRole('button', { name: ruby('叫') }));
    await user.click(check);
    expect(screen.getByText('0 of 2 right')).toBeInTheDocument();
    expect(screen.getByText('叫', { selector: 'span' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('0 of 2 right')).toBeInTheDocument(); // summary
  });

  it('builds a sentence from the tiles and checks it', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('连词成句'));
    const tiles = within(screen.getByRole('list', { name: 'Words' }));
    for (const word of ['我', '学生', '是']) {
      await user.click(tiles.getByRole('button', { name: ruby(word) }));
    }
    // Remove the misplaced word and add the words in the right order.
    await user.click(screen.getByRole('button', { name: 'Remove 学生' }));
    await user.click(screen.getByRole('button', { name: 'Remove 是' }));
    await user.click(tiles.getByRole('button', { name: ruby('是') }));
    await user.click(tiles.getByRole('button', { name: ruby('学生') }));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Right!')).toBeInTheDocument();
    expect(screen.getByText('I am a student.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('1 of 1 right')).toBeInTheDocument();
  });

  it('shows the model sentence after a wrong order', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('连词成句'));
    const tiles = within(screen.getByRole('list', { name: 'Words' }));
    for (const name of [ruby('是'), ruby('我'), ruby('学生')]) {
      await user.click(tiles.getByRole('button', { name }));
    }
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Not quite. The sentence is:')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('0 of 1 right')).toBeInTheDocument();
  });

  it('completes a dialogue: needs the given word, accepts listed answers', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('完成对话'));
    const input = screen.getByLabelText('Your answer for the gap');

    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Type your answer first.')).toBeInTheDocument();

    await user.type(input, '学习汉语');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText(/in your answer/)).toHaveTextContent('Use 什么 in your answer.');

    await user.clear(input);
    await user.type(input, '学什么？{Enter}');
    expect(screen.getByText('Right!')).toBeInTheDocument();
    expect(input).toHaveAttribute('readonly');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('1 of 1 right')).toBeInTheDocument();
  });

  it('lets the learner judge an answer outside the list', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('完成对话'));
    await user.type(screen.getByLabelText('Your answer for the gap'), '在学什么');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByText('Compare your answer with the model answer:')).toBeInTheDocument();
    expect(screen.getByText('学什么')).toBeInTheDocument(); // also accepted
    await user.click(screen.getByRole('button', { name: 'Mine is right too' }));
    expect(screen.getByText('1 of 1 right')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Another round' }));
    await user.type(screen.getByLabelText('Your answer for the gap'), '在学什么');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Mine was wrong' }));
    expect(screen.getByText('0 of 1 right')).toBeInTheDocument();
  });

  it('reveals the answer on request, which scores zero', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('完成对话'));
    await user.click(screen.getByRole('button', { name: 'Show answer' }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('0 of 1 right')).toBeInTheDocument();
  });

  it('turns the pinyin above the hanzi off and on', async () => {
    const { user } = renderScreen();
    await user.click(kindButton('完成对话'));
    const toggle = screen.getByRole('button', { name: 'Pinyin' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('rt').length).toBeGreaterThan(0);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelectorAll('rt')).toHaveLength(0);
  });
});
