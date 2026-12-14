import { describe, expect, it } from 'vitest';
import { pinyinAnnotate, vocabOverrides } from './annotate.ts';

const pinyinOf = (text: string) => pinyinAnnotate(text).map((a) => a.pinyin ?? a.text);

describe('pinyinAnnotate', () => {
  it('reads polyphones in context', () => {
    expect(pinyinOf('他还想去银行。')).toEqual(['tā', 'hái', 'xiǎng', 'qù', 'yín', 'háng', '。']);
  });

  it('uses the course spelling for neutral tones and erhua', () => {
    expect(pinyinOf('我是学生')).toEqual(['wǒ', 'shì', 'xué', 'sheng']);
    expect(pinyinOf('在哪儿')).toEqual(['zài', 'nǎ', 'r']);
    expect(pinyinOf('谢谢')).toEqual(['xiè', 'xie']);
  });

  it('leaves digits, Latin letters and punctuation without pinyin', () => {
    expect(pinyinAnnotate('4.5块')).toEqual([
      { text: '4' },
      { text: '.' },
      { text: '5' },
      { text: '块', pinyin: 'kuài' },
    ]);
  });
});

describe('vocabOverrides', () => {
  it('skips a word whose pinyin does not fit any reading', () => {
    const map = vocabOverrides([
      { lesson: 'a', hanzi: '学生', pinyin: 'xuésheng', meaning: '' },
      { lesson: 'a', hanzi: '学生', pinyin: 'xuěshēng', meaning: '' },
      { lesson: 'a', hanzi: '朋友', pinyin: 'pengyou xx', meaning: '' },
    ]);
    expect([...map.entries()]).toEqual([['学生', ['xué', 'sheng']]]);
  });
});
