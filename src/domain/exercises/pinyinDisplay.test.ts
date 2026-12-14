import { describe, expect, it } from 'vitest';
import { annotateWith, toneless, writtenSyllables } from './pinyinDisplay.ts';

describe('toneless', () => {
  it('drops the tone mark and keeps ü', () => {
    expect(toneless('shēng')).toBe('sheng');
    expect(toneless('lǜ')).toBe('lü');
    expect(toneless('ma')).toBe('ma');
  });
});

describe('writtenSyllables', () => {
  it('makes syllables written without a tone neutral', () => {
    expect(writtenSyllables('学生', 'xuésheng', [['xué', 'shēng']])).toEqual(['xué', 'sheng']);
    expect(writtenSyllables('朋友', 'péng you', [['péng', 'yǒu']])).toEqual(['péng', 'you']);
  });

  it('keeps syllables whose written tone matches', () => {
    expect(writtenSyllables('中国', 'Zhōngguó', [['zhōng', 'guó']])).toEqual(['zhōng', 'guó']);
  });

  it('merges a final 儿 written as r', () => {
    expect(writtenSyllables('哪儿', 'nǎr', [['nǎ', 'ér']])).toEqual(['nǎ', 'r']);
    expect(writtenSyllables('女儿', 'nǚ ér', [['nǚ', 'ér']])).toEqual(['nǚ', 'ér']);
  });

  it('picks the reading that fits among several', () => {
    expect(writtenSyllables('谁', 'shéi', [['shuí'], ['shéi']])).toEqual(['shéi']);
    expect(
      writtenSyllables('一起', 'yìqǐ', [
        ['yī', 'qǐ'],
        ['yì', 'qǐ'],
      ]),
    ).toEqual(['yì', 'qǐ']);
  });

  it('rejects a written tone that differs, other letters or another length', () => {
    expect(writtenSyllables('学生', 'xuěsheng', [['xué', 'shēng']])).toBeUndefined();
    expect(writtenSyllables('学生', 'xuéshēng', [['xué', 'shèng']])).toBeUndefined();
    expect(writtenSyllables('学生', 'xiésheng', [['xué', 'shēng']])).toBeUndefined();
    expect(writtenSyllables('学生', 'xué', [['xué']])).toBeUndefined();
    expect(writtenSyllables('学', 'xuǎé', [['xué']])).toBeUndefined();
    expect(writtenSyllables('学', 'xué', [])).toBeUndefined();
  });
});

describe('annotateWith', () => {
  const overrides = new Map([
    ['学生', ['xué', 'sheng']],
    ['留学生', ['liú', 'xué', 'shēng']],
  ]);

  it('gives Chinese characters their pinyin and leaves the rest plain', () => {
    expect(annotateWith('我A。', ['wǒ', undefined, undefined], new Map())).toEqual([
      { text: '我', pinyin: 'wǒ' },
      { text: 'A' },
      { text: '。' },
    ]);
  });

  it('replaces generated syllables with the longest override word', () => {
    const generated = ['wǒ', 'shì', 'liú', 'xué', 'shēng', 'xué', 'shēng'];
    const out = annotateWith('我是留学生学生', generated, overrides);
    expect(out.map((a) => a.pinyin)).toEqual(['wǒ', 'shì', 'liú', 'xué', 'shēng', 'xué', 'sheng']);
  });

  it('falls back to plain text when the generated list does not line up', () => {
    expect(annotateWith('学生', ['xué'], overrides)).toEqual([{ text: '学' }, { text: '生' }]);
  });
});
