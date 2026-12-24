// A small HSK 1 starter deck, so the app can be tried in one tap without a CSV of one's own.
// Written by hand for this app (no dictionary data); demoDeck.test.ts checks the pinyin.
import type { ImportCandidate } from './importCandidate.ts';

export const DEMO_DECK_NAME = 'HSK 1 demo';

/** [hanzi, pinyin, meaning] */
const WORDS: readonly (readonly [string, string, string])[] = [
  ['你', 'nǐ', 'you'],
  ['好', 'hǎo', 'good, well'],
  ['我', 'wǒ', 'I, me'],
  ['是', 'shì', 'to be'],
  ['不', 'bù', 'not, no'],
  ['人', 'rén', 'person'],
  ['大', 'dà', 'big'],
  ['小', 'xiǎo', 'small'],
  ['中国', 'Zhōngguó', 'China'],
  ['老师', 'lǎoshī', 'teacher'],
  ['学生', 'xuésheng', 'student'],
  ['朋友', 'péngyou', 'friend'],
  ['喝', 'hē', 'to drink'],
  ['水', 'shuǐ', 'water'],
  ['茶', 'chá', 'tea'],
  ['吃', 'chī', 'to eat'],
  ['米饭', 'mǐfàn', 'cooked rice'],
  ['谢谢', 'xièxie', 'thank you'],
  ['再见', 'zàijiàn', 'goodbye'],
  ['书', 'shū', 'book'],
];

export const DEMO_WORDS: readonly ImportCandidate[] = WORDS.map(([hanzi, pinyin, meaning]) => ({
  hanzi,
  pinyin,
  meaning,
  tags: ['hsk1', 'demo'],
  provided: { pinyin: true, meaning: true, tags: true },
}));
