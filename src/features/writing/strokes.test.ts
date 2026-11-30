import { describe, expect, it } from 'vitest';
import {
  cellLayout,
  drawSegment,
  drawStroke,
  lineWidth,
  normalize,
  redraw,
  type StrokeContext,
  type Surface,
} from './strokes.ts';

/** Records the drawing calls. */
function fakeContext() {
  const calls: string[] = [];
  const ctx: StrokeContext = {
    lineWidth: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    strokeStyle: '',
    fillStyle: '',
    clearRect: (x, y, w, h) =>
      calls.push(`clear ${String(x)},${String(y)},${String(w)},${String(h)}`),
    beginPath: () => calls.push('begin'),
    moveTo: (x, y) => calls.push(`move ${String(x)},${String(y)}`),
    lineTo: (x, y) => calls.push(`line ${String(x)},${String(y)}`),
    arc: (x, y, r) => calls.push(`arc ${String(x)},${String(y)} r${String(r)}`),
    stroke: () => calls.push('stroke'),
    fill: () => calls.push('fill'),
  };
  return { ctx, calls };
}

const SURFACE: Surface = { width: 200, height: 100, lineWidth: 6, color: 'black' };

describe('normalize', () => {
  const box = { left: 10, top: 20, width: 200, height: 100 };

  it('maps a client position to 0–1 inside the box', () => {
    expect(normalize(10, 20, box)).toEqual({ x: 0, y: 0 });
    expect(normalize(110, 70, box)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalize(210, 120, box)).toEqual({ x: 1, y: 1 });
  });

  it('clamps positions outside the box (a captured pointer can leave it)', () => {
    expect(normalize(-50, 500, box)).toEqual({ x: 0, y: 1 });
  });

  it('survives an empty box or NaN input', () => {
    expect(normalize(5, 5, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0 });
    expect(normalize(Number.NaN, 30, box)).toEqual({ x: 0, y: 0.1 });
  });
});

describe('cellLayout', () => {
  it.each([
    [0, 1, 1],
    [1, 1, 1],
    [2, 2, 1],
    [3, 2, 2],
    [4, 2, 2],
  ])('%i characters → %i×%i cells', (n, columns, rows) => {
    expect(cellLayout(n)).toEqual({ columns, rows });
  });
});

describe('lineWidth', () => {
  it('scales with the cell and never gets thinner than 3 px', () => {
    expect(lineWidth(600)).toBe(24);
    expect(lineWidth(10)).toBe(3);
  });
});

describe('drawing', () => {
  it('draws a stroke in device pixels with round caps', () => {
    const { ctx, calls } = fakeContext();
    drawStroke(
      ctx,
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 1 },
      ],
      SURFACE,
    );
    expect(calls).toEqual(['begin', 'move 0,0', 'line 100,50', 'line 200,100', 'stroke']);
    expect(ctx).toMatchObject({
      lineWidth: 6,
      lineCap: 'round',
      lineJoin: 'round',
      strokeStyle: 'black',
    });
  });

  it('draws a tap as a dot, and nothing for an empty stroke', () => {
    const { ctx, calls } = fakeContext();
    drawStroke(ctx, [{ x: 0.5, y: 0.5 }], SURFACE);
    drawStroke(ctx, [], SURFACE);
    expect(calls).toEqual(['begin', 'arc 100,50 r3', 'fill']);
  });

  it('draws a single segment', () => {
    const { ctx, calls } = fakeContext();
    drawSegment(ctx, { x: 0, y: 1 }, { x: 1, y: 0 }, SURFACE);
    expect(calls).toEqual(['begin', 'move 0,100', 'line 200,0', 'stroke']);
  });

  it('redraws every stroke at a new size (rotation keeps the drawing)', () => {
    const { ctx, calls } = fakeContext();
    const strokes = [
      [
        { x: 0.5, y: 0.5 },
        { x: 1, y: 1 },
      ],
    ];
    redraw(ctx, strokes, { ...SURFACE, width: 400, height: 400 });
    expect(calls).toEqual(['clear 0,0,400,400', 'begin', 'move 200,200', 'line 400,400', 'stroke']);
  });
});
