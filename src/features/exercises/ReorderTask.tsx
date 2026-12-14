import { useState } from 'react';
import { checkReorder, reorderSentence, scrambleWords } from '../../domain/exercises/exercises.ts';
import type { ReorderItem } from '../../domain/exercises/types.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { TILE, TILE_IDLE, TILE_RIGHT, TILE_WRONG, type TaskProps } from './task.ts';
import { ZhText } from './ZhText.tsx';

/**
 * 连词成句: tap the words in order to build the sentence; tap a word of the sentence to put it
 * back. Tiles are tracked by position, so a word that appears twice works.
 */
export function ReorderTask({
  item,
  random,
  annotate,
  showPinyin,
  onDone,
}: TaskProps<ReorderItem>) {
  const [tiles] = useState(() => scrambleWords(item, random));
  /** Indices into `tiles`, in the order chosen. */
  const [chosen, setChosen] = useState<readonly number[]>([]);
  const [correct, setCorrect] = useState<boolean>();

  const checked = correct !== undefined;
  const complete = chosen.length === tiles.length;
  const answer = chosen.map((i) => tiles[i] ?? '');

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h2 className="text-lg font-semibold">
        <span lang="zh-CN">连词成句</span> · Put the words in order
      </h2>
      <div
        aria-label="Your sentence"
        className={`flex min-h-16 flex-wrap items-center gap-2 rounded-lg border-2 border-dashed p-2 ${
          correct === true ? TILE_RIGHT : correct === false ? TILE_WRONG : TILE_IDLE
        }`}
      >
        {chosen.length === 0 && (
          <span className="text-neutral-500 dark:text-neutral-400">Tap the words below</span>
        )}
        {chosen.map((tile, k) => (
          <button
            key={tile}
            type="button"
            disabled={checked}
            aria-label={`Remove ${tiles[tile] ?? ''}`}
            onClick={() => {
              setChosen(chosen.filter((_, j) => j !== k));
            }}
            className={`${TILE} ${TILE_IDLE} disabled:opacity-100`}
          >
            <ZhText text={tiles[tile] ?? ''} annotate={annotate} showPinyin={showPinyin} />
          </button>
        ))}
        {complete && (
          <span lang="zh-CN" className="text-xl">
            {item.end}
          </span>
        )}
      </div>
      <ul aria-label="Words" className="flex flex-wrap justify-center gap-2">
        {tiles.map((word, i) => (
          <li key={i}>
            <button
              type="button"
              disabled={checked || chosen.includes(i)}
              onClick={() => {
                setChosen([...chosen, i]);
              }}
              className={`${TILE} ${TILE_IDLE}`}
            >
              <ZhText text={word} annotate={annotate} showPinyin={showPinyin} />
            </button>
          </li>
        ))}
      </ul>
      <div role="status" aria-live="polite" className="flex flex-col gap-1 text-center">
        {correct === true && <p className="font-semibold">Right!</p>}
        {correct === false && (
          <>
            <p className="font-semibold">Not quite. The sentence is:</p>
            <p className="text-xl">
              <ZhText text={reorderSentence(item)} annotate={annotate} showPinyin={showPinyin} />
            </p>
          </>
        )}
        {checked && <p className="text-neutral-600 dark:text-neutral-300">{item.meaning}</p>}
      </div>
      <div className="mt-auto">
        {checked ? (
          <button
            type="button"
            onClick={() => {
              onDone(correct ? 1 : 0, 1);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Next
          </button>
        ) : (
          <button
            type="button"
            disabled={!complete}
            onClick={() => {
              setCorrect(checkReorder(item, answer));
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Check
          </button>
        )}
      </div>
    </div>
  );
}
