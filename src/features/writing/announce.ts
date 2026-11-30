import type { ReviewItem } from '../../db/repositories/index.ts';

/** What screen readers hear on "Show answer". */
export function answerAnnouncement({ card, word }: ReviewItem): string {
  const parts =
    card.kind === 'production'
      ? [word.hanzi]
      : [word.pinyin, word.meaning || 'no meaning yet'].filter(Boolean);
  return `Answer: ${parts.join(', ')}`;
}
