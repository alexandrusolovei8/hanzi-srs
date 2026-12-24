import { describe, expect, it } from 'vitest';
import { pinyinProTool } from '../importers/enrich/pinyinTool.ts';
import { DEMO_WORDS } from './demoDeck.ts';
import { checkPinyin } from './pinyin.ts';
import { isDrawable } from './production.ts';

describe('demo deck', () => {
  it('has 20 different words, each with a meaning and a writing card', () => {
    expect(new Set(DEMO_WORDS.map((w) => w.hanzi)).size).toBe(20);
    expect(DEMO_WORDS.filter((w) => w.meaning === '' || !isDrawable(w))).toEqual([]);
  });

  it('spells the pinyin as pinyin-pro reads it (textbook neutral tones allowed)', () => {
    // 学生 and 朋友 end in a neutral tone in textbooks, which pinyin-pro does not mark.
    const neutral = new Set(['学生', '朋友']);
    const wrong = DEMO_WORDS.filter(
      (w) =>
        !neutral.has(w.hanzi) && checkPinyin(w.pinyin, pinyinProTool.readings(w.hanzi)) !== 'match',
    );
    expect(wrong).toEqual([]);
  });
});
