import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  cellLayout,
  drawSegment,
  drawStroke,
  lineWidth,
  normalize,
  redraw,
  type Box,
  type Point,
  type Stroke,
  type Surface,
} from './strokes.ts';

export interface DrawingCanvasProps {
  /** Characters to write: sets the guide cells (1, 2 in a row, 2×2 for 3–4). */
  readonly characters: number;
  /** After "Show answer": the drawing stays as it is and takes no more input. */
  readonly locked: boolean;
}

/** The stroke being drawn by the one pointer we follow. */
interface ActiveStroke {
  readonly pointerId: number;
  readonly box: Box;
  readonly points: Point[];
}

const FALLBACK_COLOR = '#171717';

/**
 * The positions the browser merged into this pointermove (smoother fast strokes). The DOM types
 * declare getCoalescedEvents, but older WebKit lacks it: fall back to the event itself.
 */
function coalescedEvents(ev: PointerEvent): readonly PointerEvent[] {
  const { getCoalescedEvents } = ev as Partial<Pick<PointerEvent, 'getCoalescedEvents'>>;
  const list = getCoalescedEvents?.call(ev) ?? [];
  return list.length > 0 ? list : [ev];
}

/**
 * A hand-writing area for production cards: plain <canvas> + Pointer Events, no library. Strokes
 * live only in memory (the drawing is never saved); remount with a new `key` for the next card.
 *
 * iPhone details: `touch-action: none` (no scroll or pinch zoom while drawing), no text selection
 * or callout/loupe on long press, pointer capture so a stroke that leaves the box keeps going, a
 * second finger (or the palm) is ignored while one stroke is in progress, and `pointercancel`
 * (system gesture, incoming call) drops the unfinished stroke instead of leaving a stray line.
 * Points are normalized (0–1), so a resize or rotation just redraws everything at the new size.
 * The guide cells are inset from the canvas edges: a stroke may start a little outside a cell.
 */
export function DrawingCanvas({ characters, locked }: DrawingCanvasProps) {
  const { columns, rows } = cellLayout(characters);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<readonly Stroke[]>([]);
  const strokesRef = useRef(strokes);
  const activeRef = useRef<ActiveStroke | null>(null);
  const surfaceRef = useRef<Surface | null>(null);
  /** Removes the window listeners added when pointer capture failed (see handlePointerDown). */
  const releaseWindowRef = useRef<(() => void) | null>(null);

  const context = () => canvasRef.current?.getContext('2d') ?? null;

  /** Sizes the backing store to the element (device pixels) and redraws everything. */
  const resize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    surfaceRef.current = {
      width,
      height,
      lineWidth: lineWidth(Math.min(width / columns, height / rows)),
      color: getComputedStyle(canvas).color || FALLBACK_COLOR,
    };
    const ctx = context();
    const active = activeRef.current;
    // A stroke in progress keeps normalizing against the box it started in: update it, or the
    // rest of the stroke would land away from the finger after a rotation.
    if (active) activeRef.current = { ...active, box: rect };
    if (ctx) {
      redraw(
        ctx,
        active ? [...strokesRef.current, active.points] : strokesRef.current,
        surfaceRef.current,
      );
    }
  }, [columns, rows]);

  useLayoutEffect(() => {
    resize();
    const canvas = canvasRef.current;
    if (typeof ResizeObserver !== 'undefined' && canvas) {
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      return () => {
        observer.disconnect();
      };
    }
    // Older engines: a rotation fires a window resize.
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
    };
  }, [resize]);

  // Undo / Clear / a finished stroke: redraw from the committed strokes, plus the stroke still in
  // progress (Undo or Clear can be tapped with another finger while drawing).
  useEffect(() => {
    strokesRef.current = strokes;
    const ctx = context();
    const active = activeRef.current;
    if (ctx && surfaceRef.current) {
      redraw(ctx, active ? [...strokes, active.points] : strokes, surfaceRef.current);
    }
  }, [strokes]);

  const stopWindowListeners = useCallback(() => {
    releaseWindowRef.current?.();
    releaseWindowRef.current = null;
  }, []);

  /** Ends the stroke in progress and keeps it. */
  const commit = useCallback(() => {
    stopWindowListeners();
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    setStrokes((s) => [...s, active.points]);
  }, [stopWindowListeners]);

  /** Drops the stroke in progress (pointercancel) and redraws without it. */
  const cancel = useCallback(() => {
    stopWindowListeners();
    if (!activeRef.current) return;
    activeRef.current = null;
    const ctx = context();
    if (ctx && surfaceRef.current) redraw(ctx, strokesRef.current, surfaceRef.current);
  }, [stopWindowListeners]);

  useEffect(() => stopWindowListeners, [stopWindowListeners]);

  // Locked mid-stroke (e.g. "Show answer" tapped with another finger): keep what was drawn.
  useEffect(() => {
    if (locked) commit();
  }, [locked, commit]);

  function handlePointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (locked || activeRef.current) return; // one stroke at a time: ignore a second finger
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const canvas = e.currentTarget;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Without capture, a release outside the canvas never reaches it and the stroke would hang
      // (every later touch ignored as a "second finger"): end it from window events instead.
      listenOnWindow(e.pointerId);
    }
    const box = canvas.getBoundingClientRect();
    const point = normalize(e.clientX, e.clientY, box);
    activeRef.current = { pointerId: e.pointerId, box, points: [point] };
    const ctx = context();
    if (ctx && surfaceRef.current) drawStroke(ctx, [point], surfaceRef.current);
  }

  function listenOnWindow(pointerId: number) {
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) commit();
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) cancel();
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    releaseWindowRef.current = () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (!active || e.pointerId !== active.pointerId) return;
    // Coalesced events: the points the browser merged into this one (smoother fast strokes).
    const ctx = context();
    for (const ev of coalescedEvents(e.nativeEvent)) {
      const point = normalize(ev.clientX, ev.clientY, active.box);
      const last = active.points[active.points.length - 1];
      active.points.push(point);
      if (ctx && surfaceRef.current && last) drawSegment(ctx, last, point, surfaceRef.current);
    }
  }

  function handlePointerEnd(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (activeRef.current?.pointerId === e.pointerId) commit();
  }

  function handlePointerCancel(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (activeRef.current?.pointerId === e.pointerId) cancel();
  }

  const count = strokes.length;
  const buttonClass =
    'min-h-14 touch-manipulation rounded-xl border-2 border-neutral-500 px-2 text-lg font-semibold disabled:opacity-40';

  return (
    <div className="flex flex-col gap-2">
      <div
        className="relative mx-auto w-full select-none [-webkit-touch-callout:none]"
        style={{
          aspectRatio: `${String(columns)} / ${String(rows)}`,
          // Leave room for the prompt and the buttons on a phone in portrait.
          maxWidth: `calc(42dvh * ${String(columns / rows)})`,
        }}
      >
        <div
          aria-hidden="true"
          data-testid="guide"
          className="pointer-events-none absolute inset-3 grid rounded-lg border-2 border-neutral-400 dark:border-neutral-600"
          style={{ gridTemplateColumns: `repeat(${String(columns)}, 1fr)` }}
        >
          {Array.from({ length: columns * rows }, (_, i) => (
            <div
              key={i}
              className="relative border border-neutral-300 before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-dashed before:border-neutral-300 after:absolute after:inset-y-0 after:left-1/2 after:border-l after:border-dashed after:border-neutral-300 dark:border-neutral-700 dark:before:border-neutral-700 dark:after:border-neutral-700"
            />
          ))}
        </div>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Your drawing: ${count === 1 ? '1 stroke' : `${String(count)} strokes`}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onLostPointerCapture={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onContextMenu={(e) => {
            e.preventDefault();
          }}
          className={`absolute inset-0 h-full w-full touch-none select-none text-neutral-900 [-webkit-touch-callout:none] dark:text-neutral-100 ${locked ? '' : 'cursor-crosshair'}`}
        />
      </div>
      {!locked && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={count === 0}
            onClick={() => {
              setStrokes((s) => s.slice(0, -1));
            }}
            className={buttonClass}
          >
            Undo stroke
          </button>
          <button
            type="button"
            disabled={count === 0}
            onClick={() => {
              setStrokes([]);
            }}
            className={buttonClass}
          >
            Clear
          </button>
        </div>
      )}
    </div>
  );
}
