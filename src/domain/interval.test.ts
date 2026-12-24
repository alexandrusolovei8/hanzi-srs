import { describe, expect, it } from 'vitest';
import { formatInterval } from './interval.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('formatInterval', () => {
  it.each([
    [0, '<1m'],
    [20_000, '<1m'],
    [MINUTE, '1m'],
    [10 * MINUTE, '10m'],
    [59.7 * MINUTE, '1h'],
    [5 * 60 * MINUTE, '5h'],
    [23.8 * 60 * MINUTE, '1d'],
    [4 * DAY, '4d'],
    [29 * DAY, '29d'],
    [45 * DAY, '1.5mo'],
    [61 * DAY, '2mo'],
    [548 * DAY, '1.5y'],
  ])('%d ms → %s', (ms, text) => {
    expect(formatInterval(ms)).toBe(text);
  });
});
