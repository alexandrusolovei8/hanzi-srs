import { pinyin } from 'pinyin-pro';
import { EXERCISE_BANK } from '../../domain/exercises/bank.ts';
import {
  annotateWith,
  writtenSyllables,
  type Annotation,
} from '../../domain/exercises/pinyinDisplay.ts';
import type { VocabWord } from '../../domain/exercises/types.ts';
import { pinyinProTool } from '../../importers/enrich/pinyinTool.ts';

/** Per-character pinyin of a text, for display above the hanzi. */
export type Annotate = (text: string) => readonly Annotation[];

/**
 * The bank's words with the syllables as the course writes them (neutral tones, erhua), used to
 * correct pinyin-pro wherever such a word appears in a sentence.
 */
export function vocabOverrides(vocab: readonly VocabWord[]): Map<string, readonly string[]> {
  const out = new Map<string, readonly string[]>();
  for (const word of vocab) {
    const syllables = writtenSyllables(word.hanzi, word.pinyin, pinyinProTool.readings(word.hanzi));
    if (syllables) out.set(word.hanzi, syllables);
  }
  return out;
}

/** pinyin-pro's reading of each character (in context), undefined for non-Chinese ones. */
function generated(text: string): (string | undefined)[] {
  return pinyin(text, { type: 'all' }).map((part) => (part.isZh ? part.pinyin : undefined));
}

let overrides: Map<string, readonly string[]> | undefined;

/** pinyin-pro (polyphones read in context) corrected with the bank's vocabulary. */
export const pinyinAnnotate: Annotate = (text) => {
  overrides ??= vocabOverrides(EXERCISE_BANK.vocab);
  return annotateWith(text, generated(text), overrides);
};
