import { useState } from 'react';
import { shuffle } from '../../domain/practice.ts';
import type { VocabWord } from '../../domain/exercises/types.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { TILE, TILE_IDLE, TILE_RIGHT, TILE_SELECTED, TILE_WRONG, type TaskProps } from './task.ts';

type Side = 'hanzi' | 'pinyin';

/**
 * 连线: tap a word, then its pinyin (or the other way round). A right pair locks in green; a wrong
 * one flashes red and the word no longer counts as a first-try match.
 */
export function MatchTask({ item: board, random, onDone }: TaskProps<readonly VocabWord[]>) {
  const [pinyinOrder] = useState(() => shuffle(board, random));
  const [selected, setSelected] = useState<{ side: Side; word: VocabWord }>();
  const [matched, setMatched] = useState<ReadonlySet<VocabWord>>(new Set());
  const [missed, setMissed] = useState<ReadonlySet<VocabWord>>(new Set());
  /** The last wrong pair, shown in red until the next tap. */
  const [wrong, setWrong] = useState<Readonly<Record<Side, VocabWord>>>();
  const [message, setMessage] = useState('');
  const done = matched.size === board.length;

  function tap(side: Side, word: VocabWord) {
    setWrong(undefined);
    if (!selected || selected.side === side) {
      setSelected(selected?.word === word && selected.side === side ? undefined : { side, word });
      return;
    }
    setSelected(undefined);
    if (selected.word === word) {
      setMatched(new Set([...matched, word]));
      setMessage(`${word.hanzi} ${word.pinyin}: right. ${word.meaning}.`);
      return;
    }
    const pair =
      side === 'hanzi'
        ? { hanzi: word, pinyin: selected.word }
        : { hanzi: selected.word, pinyin: word };
    // The word on the hanzi side is the one that was missed.
    setMissed(new Set([...missed, pair.hanzi]));
    setWrong(pair);
    setMessage('Not a pair. Try again.');
  }

  const style = (side: Side, word: VocabWord) => {
    if (matched.has(word)) return TILE_RIGHT;
    if (selected?.side === side && selected.word === word) return TILE_SELECTED;
    return wrong?.[side] === word ? TILE_WRONG : TILE_IDLE;
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h2 className="text-lg font-semibold">
        <span lang="zh-CN">连线</span> · Match the words with the pinyin
      </h2>
      <p role="status" aria-live="polite" className="min-h-6 text-center">
        {message}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <ul className="flex flex-col gap-2" aria-label="Words">
          {board.map((word) => (
            <li key={word.hanzi}>
              <button
                type="button"
                lang="zh-CN"
                disabled={matched.has(word)}
                aria-pressed={selected?.side === 'hanzi' && selected.word === word}
                onClick={() => {
                  tap('hanzi', word);
                }}
                className={`${TILE} w-full ${style('hanzi', word)} disabled:opacity-100`}
              >
                {word.hanzi}
              </button>
            </li>
          ))}
        </ul>
        <ul className="flex flex-col gap-2" aria-label="Pinyin">
          {pinyinOrder.map((word) => (
            <li key={word.hanzi}>
              <button
                type="button"
                disabled={matched.has(word)}
                aria-pressed={selected?.side === 'pinyin' && selected.word === word}
                onClick={() => {
                  tap('pinyin', word);
                }}
                className={`${TILE} w-full text-lg ${style('pinyin', word)} disabled:opacity-100`}
              >
                {word.pinyin}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {done && (
        <button
          type="button"
          onClick={() => {
            onDone(board.length - missed.size, board.length);
          }}
          className={`${BIG_BUTTON} mt-auto bg-red-700`}
        >
          Next
        </button>
      )}
    </div>
  );
}
