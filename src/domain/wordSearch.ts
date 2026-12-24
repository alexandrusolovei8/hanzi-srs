import { parsePinyin } from './pinyin.ts';
import { normalizeText } from './validation.ts';
import type { Word } from './word.ts';

/**
 * Whether a word answers a search: by hanzi, by meaning (ignoring case) or by pinyin, ignoring
 * tones and spacing (`nihao`, `ni3 hao3` and `nǐ hǎo` all find 你好). A blank query finds all.
 */
export function matchesWord(
  word: Pick<Word, 'hanzi' | 'pinyin' | 'meaning'>,
  query: string,
): boolean {
  const q = normalizeText(query).toLowerCase();
  if (q === '') return true;
  if (word.hanzi.toLowerCase().includes(q) || word.meaning.toLowerCase().includes(q)) return true;
  const letters = parsePinyin(q).letters;
  return letters !== '' && parsePinyin(word.pinyin).letters.includes(letters);
}
