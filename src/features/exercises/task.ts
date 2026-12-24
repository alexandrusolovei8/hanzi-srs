import type { Random } from '../../domain/practice.ts';
import type { Annotate } from './annotate.ts';

/** What every exercise component receives. */
export interface TaskProps<T> {
  readonly item: T;
  readonly random: Random;
  readonly annotate: Annotate;
  readonly showPinyin: boolean;
  /** The item is finished: `right` of `total` points (first-try answers). */
  readonly onDone: (right: number, total: number) => void;
}

/** A tappable word tile. */
export const TILE =
  'min-h-12 touch-manipulation rounded-lg border-2 px-3 py-1 text-xl disabled:opacity-40';
export const TILE_IDLE = 'border-grid-strong';
export const TILE_SELECTED = 'border-indigo bg-indigo-soft';
export const TILE_RIGHT = 'border-jade bg-jade-soft';
export const TILE_WRONG = 'border-pen bg-pen-soft';
