import { useState } from 'react';
import { checkFill, fillBank, splitBlank } from '../../domain/exercises/exercises.ts';
import type { FillBlankSet } from '../../domain/exercises/types.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { TILE, TILE_IDLE, TILE_RIGHT, TILE_SELECTED, TILE_WRONG, type TaskProps } from './task.ts';
import { ZhText } from './ZhText.tsx';

const GAP =
  'mx-1 inline-flex min-h-11 min-w-16 touch-manipulation items-center justify-center rounded-md border-b-2 px-2 align-bottom';

/**
 * 选词填空: pick a gap, then a word of the bank (each word once). Tapping a filled gap gives its
 * word back. "Check" marks every sentence and shows the expected word where it was wrong.
 */
export function FillTask({
  item: set,
  random,
  annotate,
  showPinyin,
  onDone,
}: TaskProps<FillBlankSet>) {
  const [bank] = useState(() => fillBank(set, random));
  const [placed, setPlaced] = useState<readonly (string | undefined)[]>(() =>
    set.sentences.map(() => undefined),
  );
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<readonly boolean[]>();

  const used = new Set(placed.filter((w): w is string => w !== undefined));
  const complete = placed.every((w) => w !== undefined);

  function tapGap(i: number) {
    if (results) return;
    if (placed[i] !== undefined) {
      setPlaced(placed.map((w, k) => (k === i ? undefined : w)));
    }
    setActive(i);
  }

  function tapWord(word: string) {
    if (results || used.has(word)) return;
    const next = placed.map((w, k) => (k === active ? word : w));
    setPlaced(next);
    const empty = next.findIndex((w, k) => w === undefined && k > active);
    setActive(empty >= 0 ? empty : next.findIndex((w) => w === undefined));
  }

  const right = results?.filter(Boolean).length ?? 0;

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h2 className="text-lg font-semibold">
        <span lang="zh-CN">选词填空</span> · Fill in the blanks (each word once)
      </h2>
      <ul aria-label="Word bank" className="flex flex-wrap justify-center gap-2">
        {bank.map((word) => (
          <li key={word}>
            <button
              type="button"
              disabled={results !== undefined || used.has(word)}
              onClick={() => {
                tapWord(word);
              }}
              className={`${TILE} ${TILE_IDLE}`}
            >
              <ZhText text={word} annotate={annotate} showPinyin={showPinyin} />
            </button>
          </li>
        ))}
      </ul>
      <ol className="flex list-decimal flex-col gap-3 pl-6 text-xl leading-loose">
        {set.sentences.map((sentence, i) => {
          const { before, after } = splitBlank(sentence.text);
          const word = placed[i];
          const result = results?.[i];
          const state =
            result === true
              ? TILE_RIGHT
              : result === false
                ? TILE_WRONG
                : i === active
                  ? TILE_SELECTED
                  : TILE_IDLE;
          return (
            <li key={sentence.text}>
              <ZhText text={before} annotate={annotate} showPinyin={showPinyin} />
              <button
                type="button"
                lang="zh-CN"
                aria-label={
                  word === undefined
                    ? `Gap ${String(i + 1)}, empty`
                    : `Gap ${String(i + 1)}: ${word}`
                }
                aria-pressed={results === undefined && i === active}
                onClick={() => {
                  tapGap(i);
                }}
                className={`${GAP} ${state}`}
              >
                {word ?? ' '}
              </button>
              <ZhText text={after} annotate={annotate} showPinyin={showPinyin} />
              {result === false && (
                <p className="text-base text-red-700 dark:text-red-400">
                  Answer: <span lang="zh-CN">{sentence.answer}</span>
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <p role="status" aria-live="polite" className="text-center font-semibold">
        {results && `${String(right)} of ${String(results.length)} right`}
      </p>
      <div className="mt-auto">
        {results ? (
          <button
            type="button"
            onClick={() => {
              onDone(right, results.length);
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
              setResults(checkFill(set, placed));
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
