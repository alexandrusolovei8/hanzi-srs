// Per-character pinyin for display above the hanzi (like the exam sheets), with the neutral tones
// and erhua that the bank's vocabulary writes (学生 xuésheng, 哪儿 nǎr) and generated readings miss.
import { parsePinyin } from '../pinyin.ts';

/** Combining tone marks (macron, acute, caron, grave); the diaeresis of ü is kept. */
const TONE_MARKS = /[̄́̌̀]/gu;

/** A syllable without its tone mark (neutral tone). */
export function toneless(syllable: string): string {
  return syllable.normalize('NFD').replace(TONE_MARKS, '').normalize('NFC');
}

/**
 * Lines `reading` (one syllable per character, e.g. from pinyin-pro) up with `written` (a word's
 * pinyin as a textbook writes it, without spaces) and returns one syllable per character, using
 * the written tones: a syllable written without a tone becomes neutral, a final 儿 written as `r`
 * becomes `r`. Undefined when they spell different syllables or a written tone differs.
 */
function align(chars: readonly string[], reading: readonly string[], written: string) {
  if (reading.length !== chars.length) return undefined;
  const plain = withWrittenTones(reading, written);
  if (plain || chars.length < 2 || chars.at(-1) !== '儿') return plain;
  return withWrittenTones([...reading.slice(0, -1), 'r'], written);
}

/** {@link align} for one candidate list of syllables. */
function withWrittenTones(syllables: readonly string[], written: string) {
  const actual = parsePinyin(written);
  const parsed = syllables.map(parsePinyin);
  if (parsed.map((p) => p.letters).join('') !== actual.letters) return undefined;

  const out: string[] = [];
  let offset = 0;
  for (const [i, p] of parsed.entries()) {
    const end = offset + p.letters.length;
    const tones = actual.tones.filter((t) => t.index >= offset && t.index < end);
    const syllable = syllables[i] ?? '';
    if (tones.length === 0) {
      out.push(toneless(syllable));
    } else {
      const [own] = p.tones;
      const [tone] = tones;
      const same =
        tones.length === 1 &&
        own?.tone === tone?.tone &&
        own?.index === (tone?.index ?? 0) - offset;
      if (!same) return undefined;
      out.push(syllable);
    }
    offset = end;
  }
  return out;
}

/** {@link align} against each candidate reading; the first that fits wins. */
export function writtenSyllables(
  hanzi: string,
  written: string,
  readings: readonly (readonly string[])[],
): string[] | undefined {
  const chars = Array.from(hanzi);
  for (const reading of readings) {
    const out = align(chars, reading, written);
    if (out) return out;
  }
  return undefined;
}

/** A piece of text and, for a Chinese character, its pinyin. */
export interface Annotation {
  readonly text: string;
  readonly pinyin?: string;
}

/**
 * Per-character annotations of `text`. `generated` has one entry per character (pinyin-pro's
 * output, with `undefined` for non-Chinese characters); wherever a word of `overrides` starts, its
 * syllables replace the generated ones (longest word first).
 */
export function annotateWith(
  text: string,
  generated: readonly (string | undefined)[],
  overrides: ReadonlyMap<string, readonly string[]>,
): Annotation[] {
  const chars = Array.from(text);
  const syllables: (string | undefined)[] = [...generated];
  if (syllables.length !== chars.length) return chars.map((c) => ({ text: c }));
  const longest = Math.max(0, ...[...overrides.keys()].map((k) => Array.from(k).length));

  for (let i = 0; i < chars.length;) {
    let matched = 0;
    for (let n = Math.min(longest, chars.length - i); n > 0; n--) {
      const word = overrides.get(chars.slice(i, i + n).join(''));
      if (word?.length === n) {
        word.forEach((s, k) => (syllables[i + k] = s));
        matched = n;
        break;
      }
    }
    i += Math.max(1, matched);
  }
  return chars.map((c, i) => {
    const pinyin = syllables[i];
    return pinyin === undefined ? { text: c } : { text: c, pinyin };
  });
}
