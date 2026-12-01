// Text from a backup is user data. Before it goes into a tool result it is cut to a length and
// stripped of characters that can hide or reorder text (control, format/bidi, line and paragraph
// separators), so it cannot fake structure or smuggle invisible instructions. Pure.

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Field lengths in tool results, in code points. */
export const TEXT_LIMITS = {
  hanzi: 32,
  pinyin: 64,
  meaning: 120,
  deckName: 100,
} as const;

/** Removes invisible characters and cuts to `max` code points, marking a cut with "…". */
export function cleanText(value: string, max: number): string {
  const chars = Array.from(value.replace(INVISIBLE, ' ').replace(/ {2,}/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}
