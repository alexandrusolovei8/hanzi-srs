import { describe, expect, it } from 'vitest';
import { matchesWord } from './wordSearch.ts';

const word = { hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'Hello there' };

describe('matchesWord', () => {
  it.each(['', '  ', '好', '你好', 'hello', 'THERE', 'nihao', 'ni3 hao3', 'nǐ', 'Hǎo'])(
    'finds it by %j',
    (query) => {
      expect(matchesWord(word, query)).toBe(true);
    },
  );

  it.each(['他', 'goodbye', 'zaijian', '3'])('does not find it by %j', (query) => {
    expect(matchesWord(word, query)).toBe(false);
  });
});
