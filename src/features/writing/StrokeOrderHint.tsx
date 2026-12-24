import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useThemeChange } from '../../ui/useThemeChange.ts';
import { loadStrokeData, type StrokeData } from '../../platform/strokeData.ts';
import { hanziWriterAnimator, type StrokeAnimator, type StrokeColors } from './strokeAnimator.ts';

export interface StrokeOrderHintProps {
  /** The word: one animated cell per character. */
  readonly hanzi: string;
  /** Injectable for tests: the self-hosted data by default. */
  readonly loadData?: (character: string) => Promise<StrokeData | undefined>;
  /** Injectable for tests: Hanzi Writer by default. */
  readonly animator?: StrokeAnimator;
}

const CELL_SIZE = 88;

/** Theme colours from the CSS tokens (index.css), read when a cell is drawn. */
function themeColors(element: HTMLElement): StrokeColors {
  const style = getComputedStyle(element);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return { stroke: read('--hint-stroke', '#c0182b'), outline: read('--hint-outline', '#c4dccb') };
}

function prefersReducedMotion(): boolean {
  // Older WebKit and jsdom have no matchMedia.
  const { matchMedia } = window as Partial<Pick<Window, 'matchMedia'>>;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Optional stroke-order help: a toggle that shows each character of the word animated stroke by
 * stroke, in its own 田字格 cell. Closed by default (it would give away a writing card); the
 * data loads only when opened. Works offline for characters the service worker has cached.
 */
export function StrokeOrderHint({
  hanzi,
  loadData = loadStrokeData,
  animator = hanziWriterAnimator,
}: StrokeOrderHintProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const characters = Array.from(hanzi);

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className="min-h-11 touch-manipulation rounded-full border border-grid px-4 text-sm font-semibold text-ink-soft"
      >
        {open ? 'Hide stroke order' : 'Show stroke order'}
      </button>
      {open && (
        <ul
          id={`${id}-panel`}
          aria-label="Stroke order"
          className="flex flex-wrap justify-center gap-2"
        >
          {characters.map((character, i) => (
            <AnimatedCell
              key={`${character}-${String(i)}`}
              character={character}
              loadData={loadData}
              animator={animator}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

type CellState = 'loading' | 'ready' | 'missing';

function AnimatedCell({
  character,
  loadData,
  animator,
}: {
  readonly character: string;
  readonly loadData: (character: string) => Promise<StrokeData | undefined>;
  readonly animator: StrokeAnimator;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<CellState>('loading');
  const [strokes, setStrokes] = useState(0);
  /** Bumped on a theme change: the animation copies its colours when it is created. */
  const [theme, setTheme] = useState(0);
  useThemeChange(
    useCallback(() => {
      setTheme((n) => n + 1);
    }, []),
  );

  useEffect(() => {
    let cancelled = false;
    /** A function, not a variable: TypeScript would keep its narrowing across the awaits. */
    const live = () => !cancelled;
    let destroy: (() => void) | undefined;
    void loadData(character).then(async (data) => {
      const element = ref.current;
      if (!live() || !element) return;
      if (!data) {
        setState('missing');
        return;
      }
      setStrokes(data.strokes.length);
      setState('ready');
      try {
        const animation = await animator(element, character, data, {
          size: CELL_SIZE,
          colors: themeColors(element),
          reducedMotion: prefersReducedMotion(),
        });
        if (live()) destroy = animation.destroy;
        else animation.destroy();
      } catch {
        if (live()) setState('missing');
      }
    });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [character, loadData, animator, theme]);

  const label =
    state === 'ready'
      ? `${character}: ${strokes === 1 ? '1 stroke' : `${String(strokes)} strokes`}`
      : state === 'missing'
        ? `${character}: stroke order not available`
        : `${character}: loading stroke order`;

  return (
    <li className="flex flex-col items-center gap-1">
      <div
        aria-hidden="true"
        className="tianzige relative rounded-md bg-paper-raised"
        style={{ width: CELL_SIZE, height: CELL_SIZE }}
      >
        <div ref={ref} className="absolute inset-0" />
        {state === 'missing' && (
          <span
            lang="zh-Hans"
            className="absolute inset-0 grid place-items-center text-6xl text-ink-faint"
          >
            {character}
          </span>
        )}
      </div>
      <p className="text-xs text-ink-soft">
        <span className="sr-only">{label}</span>
        <span aria-hidden="true">
          {state === 'ready'
            ? strokes === 1
              ? '1 stroke'
              : `${String(strokes)} strokes`
            : state === 'missing'
              ? 'Not available offline'
              : 'Loading…'}
        </span>
      </p>
    </li>
  );
}
