import { describe, expect, it } from 'vitest';
import {
  answerElapsed,
  MAX_ANSWER_MS,
  pauseAnswerTimer,
  resumeAnswerTimer,
  startAnswerTimer,
} from './answerTime.ts';

describe('answer timer (SPEC §5 "Review session": answer time)', () => {
  it('counts the time since the card was shown', () => {
    expect(answerElapsed(startAnswerTimer(1_000), 4_500)).toBe(3_500);
  });

  it('does not count the time the page was hidden', () => {
    let timer = startAnswerTimer(0);
    timer = pauseAnswerTimer(timer, 2_000); // 2 s visible
    expect(answerElapsed(timer, 600_000)).toBe(2_000); // locked for 10 min
    timer = resumeAnswerTimer(timer, 600_000);
    expect(answerElapsed(timer, 603_000)).toBe(5_000); // + 3 s visible
  });

  it('ignores a repeated pause or resume', () => {
    let timer = pauseAnswerTimer(startAnswerTimer(0), 1_000);
    timer = pauseAnswerTimer(timer, 5_000);
    timer = resumeAnswerTimer(timer, 9_000);
    timer = resumeAnswerTimer(timer, 9_500);
    expect(answerElapsed(timer, 10_000)).toBe(2_000);
  });

  it('caps the answer time at 60 s', () => {
    expect(MAX_ANSWER_MS).toBe(60_000);
    expect(answerElapsed(startAnswerTimer(0), 61_000)).toBe(60_000);
    const paused = pauseAnswerTimer(startAnswerTimer(0), 90_000);
    expect(answerElapsed(resumeAnswerTimer(paused, 100_000), 200_000)).toBe(60_000);
  });

  it('never goes negative when the clock goes back', () => {
    expect(answerElapsed(startAnswerTimer(5_000), 1_000)).toBe(0);
    expect(answerElapsed(pauseAnswerTimer(startAnswerTimer(5_000), 1_000), 9_000)).toBe(0);
  });
});
