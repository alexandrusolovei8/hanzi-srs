import type { ReviewItem } from '../../db/repositories/index.ts';
import { DrawingCanvas } from './DrawingCanvas.tsx';

interface Props {
  readonly item: ReviewItem;
  readonly revealed: boolean;
}

/**
 * The face of a card, shared by review and free practice (the buttons stay in the screens):
 * - recognition: the hanzi; "Show answer" adds pinyin and meaning;
 * - production: pinyin and meaning with a canvas to write the hanzi; "Show answer" shows the
 *   hanzi large above the canvas, whose drawing stays as it is (locked). The drawing is never
 *   saved: the canvas is keyed by card, so the next card starts blank. A screen that can show the
 *   same card twice in a row must remount StudyCard itself (give it a key per presentation).
 */
export function StudyCard({ item, revealed }: Props) {
  const { card, word } = item;

  if (card.kind === 'production') {
    return (
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex flex-col items-center gap-1 text-center">
          {revealed ? (
            <p lang="zh-Hans" className="text-6xl leading-tight font-medium break-all">
              {word.hanzi}
            </p>
          ) : (
            <p className="text-sm font-semibold text-neutral-600 uppercase dark:text-neutral-400">
              Write the word
            </p>
          )}
          {word.pinyin && (
            <p lang="zh-Latn-pinyin" className={revealed ? 'text-xl' : 'text-3xl'}>
              {word.pinyin}
            </p>
          )}
          <p className={revealed ? 'text-lg' : 'text-xl'}>{word.meaning}</p>
        </div>
        <DrawingCanvas key={card.id} characters={Array.from(word.hanzi).length} locked={revealed} />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <p lang="zh-Hans" className="text-7xl leading-tight font-medium break-all">
        {word.hanzi}
      </p>
      {revealed && (
        <div className="flex flex-col gap-2">
          {word.pinyin && (
            <p lang="zh-Latn-pinyin" className="text-2xl">
              {word.pinyin}
            </p>
          )}
          {word.meaning ? (
            <p className="text-xl">{word.meaning}</p>
          ) : (
            <p className="text-xl text-neutral-600 italic dark:text-neutral-400">No meaning yet</p>
          )}
        </div>
      )}
    </div>
  );
}
