import { describe, expect, it } from 'vitest';
import type { Random } from '../practice.ts';
import {
  ALL_LESSONS,
  checkDialogue,
  checkFill,
  checkReorder,
  countsFor,
  fillBank,
  givenParts,
  matchBoards,
  modelLine,
  normalizeAnswer,
  pickItems,
  reorderSentence,
  scrambleWords,
  splitBlank,
  usesGiven,
  vocabFor,
} from './exercises.ts';
import type { DialogueItem, ExerciseBank, FillBlankSet, ReorderItem, VocabWord } from './types.ts';

/** Deterministic pseudo-random source (LCG), so shuffles differ between calls but not runs. */
function seeded(seed = 1): Random {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

/** Always 0: Fisher–Yates then rotates the list by one. */
const zero: Random = () => 0;

const word = (hanzi: string, pinyin: string, lesson = 'a'): VocabWord => ({
  hanzi,
  pinyin,
  lesson,
  meaning: hanzi,
});

const reorder: ReorderItem = {
  id: 'r1',
  lesson: 'a',
  words: ['我', '早上七点', '起床'],
  end: '。',
  alternatives: [['早上七点', '我', '起床']],
  meaning: 'I get up at seven.',
};

const fill: FillBlankSet = {
  id: 'f1',
  lesson: 'a',
  sentences: [
    { text: '你__什么名字？', answer: '叫' },
    { text: '他__哪国人？', answer: '是' },
    { text: '你是留学生__？', answer: '吗' },
  ],
};

const dialogue: DialogueItem = {
  id: 'd1',
  lesson: 'b',
  lines: [
    { speaker: 'A', text: '我也去图书馆，你__吧。' },
    { speaker: 'B', text: '好。' },
  ],
  given: '跟……一起',
  answers: ['跟我一起去'],
};

const bank: ExerciseBank = {
  lessons: [
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
  ],
  vocab: [word('是', 'shì'), word('十', 'shí'), word('事', 'shì', 'b'), word('是', 'shì', 'b')],
  fill: [fill],
  reorder: [reorder],
  dialogue: [dialogue],
};

describe('vocabFor / countsFor', () => {
  it('filters by lesson and keeps a word repeated in several lessons once', () => {
    expect(vocabFor(bank, 'a').map((w) => w.hanzi)).toEqual(['是', '十']);
    expect(vocabFor(bank, 'b').map((w) => w.hanzi)).toEqual(['事', '是']);
    expect(vocabFor(bank, ALL_LESSONS).map((w) => w.hanzi)).toEqual(['是', '十', '事']);
  });

  it('counts what each lesson offers', () => {
    expect(countsFor(bank, 'a')).toEqual({ match: 2, fill: 1, reorder: 1, dialogue: 0 });
    expect(countsFor(bank, ALL_LESSONS)).toEqual({ match: 3, fill: 1, reorder: 1, dialogue: 1 });
  });
});

describe('matchBoards', () => {
  const many = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千', '万'].map(
    (h, i) => word(h, `p${String(i)}`),
  );

  it('fills boards of the given size without repeating a word', () => {
    const boards = matchBoards(many, seeded(), 3, 6);
    expect(boards.map((b) => b.length)).toEqual([6, 6]);
    const hanzi = boards.flat().map((w) => w.hanzi);
    expect(new Set(hanzi).size).toBe(12);
  });

  it('stops at the requested number of boards', () => {
    expect(matchBoards(many, seeded(), 1, 4)).toHaveLength(1);
  });

  it('never puts two words with the same pinyin on one board', () => {
    const words = [word('是', 'shì'), word('事', 'shì'), word('十', 'shí'), word('四', 'sì')];
    const boards = matchBoards(words, zero, 2, 6);
    for (const board of boards) {
      expect(board.filter((w) => w.pinyin === 'shì').length).toBeLessThanOrEqual(1);
    }
    // The clashing word moves to the next board, which is too small to play and is dropped.
    expect(boards).toHaveLength(1);
    expect(boards[0]).toHaveLength(3);
  });

  it('returns nothing when fewer than two words remain', () => {
    expect(matchBoards([word('是', 'shì')], zero, 2)).toEqual([]);
    expect(matchBoards([], zero, 2)).toEqual([]);
  });
});

describe('pickItems', () => {
  it('keeps only the lesson and at most `size` items', () => {
    const items = [
      { id: 1, lesson: 'a' },
      { id: 2, lesson: 'b' },
      { id: 3, lesson: 'a' },
    ];
    expect(pickItems(items, 'b', zero, 5)).toEqual([{ id: 2, lesson: 'b' }]);
    expect(pickItems(items, ALL_LESSONS, seeded(), 2)).toHaveLength(2);
    expect(pickItems(items, 'a', seeded(), 0)).toHaveLength(1);
  });
});

describe('fill in the blanks', () => {
  it('splits a sentence around its gap', () => {
    expect(splitBlank('你__什么名字？')).toEqual({ before: '你', after: '什么名字？' });
    expect(splitBlank('没有空')).toEqual({ before: '没有空', after: '' });
  });

  it('offers every answer once in the bank', () => {
    expect(fillBank(fill, seeded()).sort()).toEqual(['叫', '吗', '是'].sort());
  });

  it('checks each gap on its own', () => {
    expect(checkFill(fill, ['叫', '吗', undefined])).toEqual([true, false, false]);
    expect(checkFill(fill, ['叫', '是', '吗'])).toEqual([true, true, true]);
  });
});

describe('reorder', () => {
  it('accepts the model order and its alternatives only', () => {
    expect(checkReorder(reorder, ['我', '早上七点', '起床'])).toBe(true);
    expect(checkReorder(reorder, ['早上七点', '我', '起床'])).toBe(true);
    expect(checkReorder(reorder, ['起床', '我', '早上七点'])).toBe(false);
    expect(checkReorder(reorder, ['我', '起床'])).toBe(false);
  });

  it('writes the model sentence with its punctuation', () => {
    expect(reorderSentence(reorder)).toBe('我早上七点起床。');
  });

  it('scrambles into a wrong order when one exists', () => {
    for (let seed = 1; seed < 20; seed++) {
      const out = scrambleWords(reorder, seeded(seed));
      expect([...out].sort()).toEqual([...reorder.words].sort());
      expect(checkReorder(reorder, out)).toBe(false);
    }
  });

  it('gives up after a few tries when every order is correct', () => {
    const same: ReorderItem = { ...reorder, words: ['好', '好'], alternatives: [] };
    expect(scrambleWords(same, seeded())).toEqual(['好', '好']);
  });
});

describe('dialogue', () => {
  it('ignores spaces and punctuation of either width', () => {
    expect(normalizeAnswer(' 跟我 一起去。')).toBe('跟我一起去');
    expect(normalizeAnswer('几号?')).toBe('几号');
    expect(normalizeAnswer('几号？')).toBe('几号');
  });

  it('splits a given word with an ellipsis into its parts', () => {
    expect(givenParts('跟……一起')).toEqual(['跟', '一起']);
    expect(givenParts('这儿有...吗')).toEqual(['这儿有', '吗']);
    expect(givenParts('什么')).toEqual(['什么']);
  });

  it('requires the parts of the given word in order', () => {
    expect(usesGiven('跟……一起', '跟他一起去')).toBe(true);
    expect(usesGiven('跟……一起', '一起跟他去')).toBe(false);
    expect(usesGiven('什么', '做什么工作')).toBe(true);
  });

  it('grades an answer', () => {
    expect(checkDialogue(dialogue, '跟我一起去。')).toBe('correct');
    expect(checkDialogue(dialogue, '跟他们一起去')).toBe('compare');
    expect(checkDialogue(dialogue, '一起去')).toBe('missing-given');
    expect(checkDialogue(dialogue, ' 。')).toBe('empty');
  });

  it('fills the gap with the model answer', () => {
    expect(modelLine(dialogue)).toBe('我也去图书馆，你跟我一起去吧。');
    expect(modelLine({ ...dialogue, lines: [{ speaker: 'A', text: '没有空' }] })).toBe('');
    expect(modelLine({ ...dialogue, answers: [] })).toBe('我也去图书馆，你吧。');
  });
});
