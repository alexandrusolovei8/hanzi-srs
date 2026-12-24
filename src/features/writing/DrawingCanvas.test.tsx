import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingCanvas } from './DrawingCanvas.tsx';

/** jsdom has no canvas 2D context, pointer capture or ResizeObserver: fake them. */
let calls: string[];
let box = { left: 0, top: 0, width: 200, height: 200 };
let resizeCallbacks: (() => void)[];
let capture: ReturnType<typeof vi.fn<(pointerId: number) => void>>;

beforeEach(() => {
  calls = [];
  box = { left: 0, top: 0, width: 200, height: 200 };
  resizeCallbacks = [];
  const ctx = {
    clearRect: (_x: number, _y: number, w: number, h: number) =>
      calls.push(`clear ${String(w)}x${String(h)}`),
    beginPath: () => calls.push('begin'),
    moveTo: (x: number, y: number) => calls.push(`move ${String(x)},${String(y)}`),
    lineTo: (x: number, y: number) => calls.push(`line ${String(x)},${String(y)}`),
    arc: (x: number, y: number) => calls.push(`dot ${String(x)},${String(y)}`),
    stroke: () => calls.push('stroke'),
    fill: () => calls.push('fill'),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...box,
    right: box.left + box.width,
    bottom: box.top + box.height,
    x: box.left,
    y: box.top,
    toJSON: () => box,
  }));
  capture = vi.fn<(pointerId: number) => void>();
  HTMLCanvasElement.prototype.setPointerCapture = capture;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const canvas = () => screen.getByRole('img', { name: /^Your drawing/u });
const strokesLabel = () => canvas().getAttribute('aria-label');

const touch = (pointerId: number, x: number, y: number) => ({
  pointerId,
  pointerType: 'touch',
  isPrimary: pointerId === 1,
  clientX: x,
  clientY: y,
});

/** A full stroke with one finger: down, moves, up. */
function drawStroke(points: [number, number][], pointerId = 1) {
  const [first, ...rest] = points;
  if (!first) return;
  fireEvent.pointerDown(canvas(), touch(pointerId, ...first));
  for (const p of rest) fireEvent.pointerMove(canvas(), touch(pointerId, ...p));
  fireEvent.pointerUp(canvas(), touch(pointerId, ...(rest.at(-1) ?? first)));
}

describe('DrawingCanvas', () => {
  it('records strokes; Undo stroke removes the last one and Clear removes all', async () => {
    const user = userEvent.setup();
    render(<DrawingCanvas characters={1} locked={false} />);
    expect(strokesLabel()).toBe('Your drawing: 0 strokes');
    expect(screen.getByRole('button', { name: 'Undo stroke' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();

    drawStroke([
      [10, 10],
      [100, 100],
    ]);
    drawStroke([
      [50, 150],
      [150, 50],
    ]);
    drawStroke([[20, 20]]); // a tap: a dot
    expect(strokesLabel()).toBe('Your drawing: 3 strokes');

    calls = [];
    await user.click(screen.getByRole('button', { name: 'Undo stroke' }));
    expect(strokesLabel()).toBe('Your drawing: 2 strokes');
    expect(calls[0]).toBe('clear 200x200'); // redrawn without the dot
    expect(calls).not.toContain('dot 20,20');

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(strokesLabel()).toBe('Your drawing: 0 strokes');
  });

  it('draws in device pixels while the finger moves', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    render(<DrawingCanvas characters={1} locked={false} />);
    expect(canvas()).toHaveProperty('width', 400);
    calls = [];
    fireEvent.pointerDown(canvas(), touch(1, 50, 50));
    fireEvent.pointerMove(canvas(), touch(1, 100, 150));
    expect(calls).toEqual([
      'begin',
      'dot 100,100',
      'fill',
      'begin',
      'move 100,100',
      'line 200,300',
      'stroke',
    ]);
    expect(capture).toHaveBeenCalledWith(1);
  });

  it('ignores a second finger while a stroke is in progress', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 10, 10));
    fireEvent.pointerDown(canvas(), touch(2, 150, 150)); // palm or second finger
    fireEvent.pointerMove(canvas(), touch(2, 160, 160));
    fireEvent.pointerUp(canvas(), touch(2, 160, 160));
    expect(strokesLabel()).toBe('Your drawing: 0 strokes'); // the first stroke is still open
    fireEvent.pointerUp(canvas(), touch(1, 20, 20));
    expect(strokesLabel()).toBe('Your drawing: 1 stroke');
  });

  it('pointercancel drops the unfinished stroke and redraws without it', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    drawStroke([
      [10, 10],
      [50, 50],
    ]);
    fireEvent.pointerDown(canvas(), touch(1, 100, 100));
    fireEvent.pointerMove(canvas(), touch(1, 180, 180));
    calls = [];
    fireEvent.pointerCancel(canvas(), touch(1, 180, 180));
    fireEvent.lostPointerCapture(canvas(), touch(1, 180, 180)); // follows the cancel: no-op

    expect(strokesLabel()).toBe('Your drawing: 1 stroke');
    expect(calls).toEqual(['clear 200x200', 'begin', 'move 10,10', 'line 50,50', 'stroke']);
  });

  it('without pointer capture, a release outside the canvas still ends the stroke', () => {
    capture.mockImplementation(() => {
      throw new DOMException('pointer is not active', 'InvalidStateError');
    });
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 10, 10));
    fireEvent.pointerMove(canvas(), touch(1, 190, 190));
    fireEvent.pointerUp(window, touch(1, 400, 400)); // released off the canvas
    expect(strokesLabel()).toBe('Your drawing: 1 stroke');

    drawStroke([
      [20, 20],
      [30, 30],
    ]); // the canvas is not stuck
    expect(strokesLabel()).toBe('Your drawing: 2 strokes');

    fireEvent.pointerDown(canvas(), touch(1, 50, 50));
    fireEvent.pointerCancel(window, touch(1, 50, 50)); // cancelled off the canvas: dropped
    drawStroke([[60, 60]]);
    expect(strokesLabel()).toBe('Your drawing: 3 strokes');
  });

  it('removes its window listeners when unmounted mid-stroke without capture', () => {
    capture.mockImplementation(() => {
      throw new DOMException('pointer is not active', 'InvalidStateError');
    });
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 10, 10));
    unmount(); // e.g. the user went home while drawing
    const removed = remove.mock.calls.map(([type]) => type);
    expect(removed).toEqual(expect.arrayContaining(['pointerup', 'pointercancel']));
  });

  it('Undo or Clear tapped with another finger keeps the stroke in progress on screen', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    drawStroke([
      [10, 10],
      [20, 20],
    ]);
    fireEvent.pointerDown(canvas(), touch(1, 100, 100)); // still drawing
    fireEvent.pointerMove(canvas(), touch(1, 150, 150));

    calls = [];
    fireEvent.click(screen.getByRole('button', { name: 'Undo stroke' }));
    expect(calls).toEqual(['clear 200x200', 'begin', 'move 100,100', 'line 150,150', 'stroke']);

    calls = [];
    fireEvent.click(screen.getByRole('button', { name: 'Clear' })); // nothing committed left
    fireEvent.pointerUp(canvas(), touch(1, 150, 150));
    expect(strokesLabel()).toBe('Your drawing: 1 stroke');
  });

  it('a resize in the middle of a stroke keeps the rest of it under the finger', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 100, 100)); // centre of the 200 px box
    box = { left: 0, top: 0, width: 400, height: 400 }; // rotated while drawing
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });
    calls = [];
    fireEvent.pointerMove(canvas(), touch(1, 200, 200)); // centre of the new box
    expect(calls).toEqual(['begin', 'move 200,200', 'line 200,200', 'stroke']);
  });

  it('a lost pointer capture ends the stroke like pointerup', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 10, 10));
    fireEvent.lostPointerCapture(canvas(), touch(1, 10, 10));
    expect(strokesLabel()).toBe('Your drawing: 1 stroke');
  });

  it('ignores a mouse button other than the main one', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 2,
      clientX: 5,
      clientY: 5,
    });
    fireEvent.pointerUp(canvas(), { pointerId: 1, pointerType: 'mouse', button: 2 });
    expect(strokesLabel()).toBe('Your drawing: 0 strokes');
  });

  it('keeps the strokes in normalized coordinates and redraws them on resize or rotation', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    drawStroke([
      [100, 100],
      [200, 200],
    ]);
    box = { left: 0, top: 0, width: 300, height: 300 }; // rotated: the box grew
    calls = [];
    act(() => {
      for (const callback of resizeCallbacks) callback();
    });
    expect(canvas()).toHaveProperty('width', 300);
    expect(calls).toEqual(['clear 300x300', 'begin', 'move 150,150', 'line 300,300', 'stroke']);
  });

  it('a stroke that leaves the box is clamped to its edge (pointer capture keeps it going)', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    fireEvent.pointerDown(canvas(), touch(1, 190, 100));
    calls = [];
    fireEvent.pointerMove(canvas(), touch(1, 260, -40));
    expect(calls).toContain('line 200,0');
  });

  it('when locked, keeps the drawing, takes no input and hides Clear and Undo', () => {
    const { rerender } = render(<DrawingCanvas characters={1} locked={false} />);
    drawStroke([
      [10, 10],
      [60, 60],
    ]);
    fireEvent.pointerDown(canvas(), touch(1, 100, 100)); // still drawing when locked

    rerender(<DrawingCanvas characters={1} locked />);
    expect(strokesLabel()).toBe('Your drawing: 2 strokes'); // the open stroke is kept
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo stroke' })).not.toBeInTheDocument();

    drawStroke([
      [30, 30],
      [40, 40],
    ]);
    expect(strokesLabel()).toBe('Your drawing: 2 strokes');
  });

  it('shows one guide cell per character: 1, 2 in a row, 2×2', () => {
    const cells = () => screen.getByTestId('guide').children.length;
    const { rerender } = render(<DrawingCanvas characters={1} locked={false} />);
    expect(cells()).toBe(1);
    rerender(<DrawingCanvas characters={2} locked={false} />);
    expect(cells()).toBe(2);
    rerender(<DrawingCanvas characters={3} locked={false} />);
    expect(cells()).toBe(4);
  });

  it('blocks scrolling, zooming and the long-press callout on the drawing area', () => {
    render(<DrawingCanvas characters={1} locked={false} />);
    expect(canvas()).toHaveClass('touch-none', 'select-none', '[-webkit-touch-callout:none]');
    expect(fireEvent.contextMenu(canvas())).toBe(false); // default prevented
    expect(fireEvent.pointerDown(canvas(), touch(1, 5, 5))).toBe(false);
  });

  it('re-reads the ink colour when the theme changes, and redraws the strokes in it', async () => {
    const colors: unknown[] = [];
    const ctx = HTMLCanvasElement.prototype.getContext.call(document.createElement('canvas'), '2d');
    Object.defineProperty(ctx, 'strokeStyle', { set: (v) => colors.push(v), configurable: true });
    render(<DrawingCanvas characters={1} locked={false} />);
    drawStroke([
      [10, 10],
      [20, 20],
    ]);
    expect(colors.at(-1)).toBe('rgb(0, 0, 0)'); // jsdom's default text colour

    // What the dark tokens do to `text-ink`, without the stylesheet.
    canvas().style.color = 'rgb(230, 240, 230)';
    await act(async () => {
      document.documentElement.setAttribute('data-theme', 'dark');
      await Promise.resolve();
    });
    expect(colors.at(-1)).toBe('rgb(230, 240, 230)');
    document.documentElement.removeAttribute('data-theme');
  });

  it('falls back to window resize events without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { unmount } = render(<DrawingCanvas characters={1} locked={false} />);
    box = { left: 0, top: 0, width: 120, height: 120 };
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(canvas()).toHaveProperty('width', 120);
    unmount();
  });
});
