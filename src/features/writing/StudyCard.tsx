import type { ReviewItem } from '../../db/repositories/index.ts';
import { isDrawable } from '../../domain/production.ts';
import type { SpeechEnv } from '../../platform/speech.ts';
import { DrawingCanvas } from './DrawingCanvas.tsx';
import { ListenButton } from './ListenButton.tsx';
import { StrokeOrderHint, type StrokeOrderHintProps } from './StrokeOrderHint.tsx';

interface Props {
  readonly item: ReviewItem;
  readonly revealed: boolean;
  /** Injectable for tests (stroke data and animator); the real ones by default. */
  readonly strokeHint?: Omit<StrokeOrderHintProps, 'hanzi'> | undefined;
  /** Injectable for tests: the browser's speech synthesis by default. */
  readonly speech?: SpeechEnv | undefined;
}

/** Cell size and type size of the 田字格 hanzi, by number of characters (1–4). */
const CELL: Record<number, string> = {
  1: 'size-40 text-[7.5rem]',
  2: 'size-28 text-7xl',
  3: 'size-22 text-6xl',
  4: 'size-20 text-5xl',
};
const SMALL_CELL: Record<number, string> = {
  1: 'size-24 text-7xl',
  2: 'size-20 text-6xl',
  3: 'size-16 text-5xl',
  4: 'size-16 text-5xl',
};

/**
 * The word in 田字格 cells, one per character, as in a copybook; a word that cannot be written
 * by hand (a sentence, Latin letters) is set as plain text instead. Screen readers get the whole
 * word once (the cells are hidden from them), not one character per cell.
 */
function HanziCells({
  hanzi,
  tags,
  small = false,
}: {
  readonly hanzi: string;
  readonly tags: readonly string[];
  readonly small?: boolean;
}) {
  const characters = Array.from(hanzi);
  if (!isDrawable({ hanzi, tags })) {
    return (
      <p lang="zh-Hans" className={`${small ? 'text-5xl' : 'text-6xl'} leading-tight break-all`}>
        {hanzi}
      </p>
    );
  }
  const size = (small ? SMALL_CELL : CELL)[characters.length] ?? 'size-20 text-5xl';
  return (
    <div>
      <p lang="zh-Hans" className="sr-only">
        {hanzi}
      </p>
      <div aria-hidden="true" lang="zh-Hans" className="flex flex-wrap justify-center">
        {characters.map((c, i) => (
          <span
            key={`${c}-${String(i)}`}
            className={`tianzige relative grid place-items-center bg-paper-raised leading-none ${size} ${i > 0 ? '-ml-[1.5px]' : ''}`}
          >
            {c}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * The face of a card, shared by review and free practice (the buttons stay in the screens):
 * - recognition: the hanzi; "Show answer" adds pinyin and meaning, and the stroke-order hint;
 * - production: pinyin and meaning with a canvas to write the hanzi, and an optional stroke-order
 *   hint (closed, it gives the answer away); "Show answer" shows the hanzi above the canvas, whose
 *   drawing stays as it is (locked). The drawing is never saved: the canvas is keyed by card, so
 *   the next card starts blank.
 * "Listen" says the word with the device's Mandarin voice: on a production card at once (its
 * pinyin is already on screen), on a recognition card only after "Show answer" (hearing the word
 * would give the pinyin away). A screen that can show the same card twice in a row must remount
 *   StudyCard itself (give it a key per presentation).
 */
export function StudyCard({ item, revealed, strokeHint, speech }: Props) {
  const { card, word } = item;
  const drawable = isDrawable(word);

  if (card.kind === 'production') {
    return (
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex flex-col items-center gap-1 text-center">
          {revealed ? (
            <div className="reveal-in">
              <HanziCells hanzi={word.hanzi} tags={word.tags} small />
            </div>
          ) : (
            <p className="text-sm font-semibold text-ink-soft">Write the word</p>
          )}
          {word.pinyin && (
            <p lang="zh-Latn-pinyin" className={revealed ? 'text-xl' : 'text-3xl font-semibold'}>
              {word.pinyin}
            </p>
          )}
          <p className={revealed ? 'text-lg text-ink-soft' : 'text-xl'}>{word.meaning}</p>
          <ListenButton text={word.hanzi} speech={speech} />
        </div>
        {drawable && <StrokeOrderHint key={card.id} hanzi={word.hanzi} {...strokeHint} />}
        <DrawingCanvas key={card.id} characters={Array.from(word.hanzi).length} locked={revealed} />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
      <HanziCells hanzi={word.hanzi} tags={word.tags} />
      {revealed && (
        <div className="reveal-in flex flex-col gap-2">
          {word.pinyin && (
            <p lang="zh-Latn-pinyin" className="text-2xl font-semibold">
              {word.pinyin}
            </p>
          )}
          {word.meaning ? (
            <p className="text-xl">{word.meaning}</p>
          ) : (
            <p className="text-xl text-ink-soft italic">No meaning yet</p>
          )}
          <div className="flex justify-center">
            <ListenButton text={word.hanzi} speech={speech} />
          </div>
        </div>
      )}
      {revealed && drawable && <StrokeOrderHint hanzi={word.hanzi} {...strokeHint} />}
    </div>
  );
}
