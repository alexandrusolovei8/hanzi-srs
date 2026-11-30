// Stroke geometry for the drawing canvas. Pure: no DOM, so it is unit-tested directly.
// Points are stored normalized to the canvas box (0–1 on both axes), so the drawing survives a
// resize or a screen rotation: it is simply redrawn at the new pixel size.

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Stroke = readonly Point[];

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** A client (CSS px) position as a normalized point inside `box`, clamped to the box. */
export function normalize(clientX: number, clientY: number, box: Box): Point {
  return {
    x: box.width > 0 ? clamp01((clientX - box.left) / box.width) : 0,
    y: box.height > 0 ? clamp01((clientY - box.top) / box.height) : 0,
  };
}

/** Layout of the guide cells: 1 cell, 2 in a row, or 2×2 for 3–4 characters. */
export function cellLayout(characters: number): {
  readonly columns: number;
  readonly rows: number;
} {
  if (characters <= 1) return { columns: 1, rows: 1 };
  if (characters === 2) return { columns: 2, rows: 1 };
  return { columns: 2, rows: 2 };
}

/** Line width in device px: proportional to one cell, so strokes look the same at any size. */
export function lineWidth(cellPx: number): number {
  return Math.max(3, Math.round(cellPx * 0.04));
}

/** The subset of CanvasRenderingContext2D the renderer uses (easy to fake in tests). */
export interface StrokeContext {
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  stroke(): void;
  fill(): void;
}

export interface Surface {
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  readonly lineWidth: number;
  readonly color: string;
}

function style(ctx: StrokeContext, surface: Surface) {
  ctx.lineWidth = surface.lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = surface.color;
  ctx.fillStyle = surface.color;
}

/** Draws one stroke; a single point (a tap) becomes a dot. */
export function drawStroke(ctx: StrokeContext, stroke: Stroke, surface: Surface): void {
  const [first, ...rest] = stroke;
  if (!first) return;
  style(ctx, surface);
  ctx.beginPath();
  if (rest.length === 0) {
    ctx.arc(
      first.x * surface.width,
      first.y * surface.height,
      surface.lineWidth / 2,
      0,
      2 * Math.PI,
    );
    ctx.fill();
    return;
  }
  ctx.moveTo(first.x * surface.width, first.y * surface.height);
  for (const p of rest) ctx.lineTo(p.x * surface.width, p.y * surface.height);
  ctx.stroke();
}

/** Draws only the newest segment of a stroke in progress (cheap, during pointermove). */
export function drawSegment(ctx: StrokeContext, from: Point, to: Point, surface: Surface): void {
  style(ctx, surface);
  ctx.beginPath();
  ctx.moveTo(from.x * surface.width, from.y * surface.height);
  ctx.lineTo(to.x * surface.width, to.y * surface.height);
  ctx.stroke();
}

/** Clears the canvas and draws every stroke again (after a resize, undo or clear). */
export function redraw(ctx: StrokeContext, strokes: readonly Stroke[], surface: Surface): void {
  ctx.clearRect(0, 0, surface.width, surface.height);
  for (const stroke of strokes) drawStroke(ctx, stroke, surface);
}
