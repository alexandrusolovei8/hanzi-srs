import { describe, expect, it } from 'vitest';
import { Grade } from './card.ts';
import {
  answerPractice,
  nextPracticeBatch,
  PRACTICE_BATCH_SIZE,
  shuffle,
  startPractice,
  type Random,
} from './practice.ts';

/** Replays the given values in a loop. */
const sequence =
  (...values: number[]): Random =>
  () => {
    const value = values.shift() ?? 0;
    values.push(value);
    return value;
  };

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('shuffle', () => {
  it('returns a permutation and leaves the input untouched', () => {
    const input = range(10);
    const out = shuffle(input, sequence(0.3, 0.9, 0.1, 0.6));
    expect(input).toEqual(range(10));
    expect([...out].sort((a, b) => a - b)).toEqual(range(10));
    expect(out).not.toEqual(input);
  });

  it('is deterministic for a given random source', () => {
    expect(shuffle(['a', 'b', 'c'], () => 0)).toEqual(['b', 'c', 'a']);
    expect(shuffle(['a', 'b', 'c'], () => 0.999)).toEqual(['a', 'b', 'c']);
  });

  it('never indexes past the end, even if the source returns 1', () => {
    expect(shuffle(['a', 'b', 'c'], () => 1)).toEqual(['a', 'b', 'c']);
  });

  it('handles empty and single-item lists', () => {
    expect(shuffle([], Math.random)).toEqual([]);
    expect(shuffle(['a'], Math.random)).toEqual(['a']);
  });
});

describe('nextPracticeBatch', () => {
  it('takes batches from the shuffled pool without repeats until it runs out', () => {
    const all = range(45);
    const first = nextPracticeBatch([], all, sequence(0.5, 0.2, 0.8));
    expect(first.batch).toHaveLength(PRACTICE_BATCH_SIZE);
    const second = nextPracticeBatch(first.pool, all, () => 0);
    const third = nextPracticeBatch(second.pool, all, () => 0);
    expect(third.batch).toHaveLength(5);
    expect(third.pool).toEqual([]);
    const seen = [...first.batch, ...second.batch, ...third.batch];
    expect(new Set(seen).size).toBe(45);

    const fourth = nextPracticeBatch(third.pool, all, () => 0); // reshuffled
    expect(fourth.batch).toHaveLength(PRACTICE_BATCH_SIZE);
  });

  it('uses a custom size, at least one card', () => {
    expect(nextPracticeBatch([], range(5), () => 0, 2).batch).toHaveLength(2);
    expect(nextPracticeBatch([], range(5), () => 0, 0).batch).toHaveLength(1);
  });

  it('returns an empty batch when there is nothing to practise', () => {
    expect(nextPracticeBatch([], [], Math.random)).toEqual({ batch: [], pool: [] });
  });
});

describe('practice session', () => {
  it('removes a card on Hard/Good/Easy and sends it to the end on Again', () => {
    let session = startPractice(['a', 'b', 'c']);
    session = answerPractice(session, Grade.Again);
    expect(session.queue).toEqual(['b', 'c', 'a']);
    session = answerPractice(session, Grade.Good);
    session = answerPractice(session, Grade.Hard);
    expect(session.queue).toEqual(['a']);
    session = answerPractice(session, Grade.Easy);
    expect(session).toEqual({
      queue: [],
      answers: 4,
      byGrade: { [Grade.Again]: 1, [Grade.Hard]: 1, [Grade.Good]: 1, [Grade.Easy]: 1 },
    });
  });

  it('an all-Again batch keeps going (the user stops it with Finish)', () => {
    let session = startPractice(['a']);
    for (let i = 0; i < 5; i++) session = answerPractice(session, Grade.Again);
    expect(session.queue).toEqual(['a']);
    expect(session.answers).toBe(5);
  });

  it('ignores an answer when the batch is already empty', () => {
    const empty = startPractice<string>([]);
    expect(answerPractice(empty, Grade.Good)).toBe(empty);
  });
});
