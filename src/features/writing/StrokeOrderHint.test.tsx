import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { StrokeData } from '../../platform/strokeData.ts';
import type { StrokeAnimator } from './strokeAnimator.ts';
import { StrokeOrderHint } from './StrokeOrderHint.tsx';

const data = (strokes: number): StrokeData => ({
  strokes: Array.from({ length: strokes }, () => 'M 0 0'),
  medians: Array.from({ length: strokes }, () => [[0, 0]]),
});

function setup(known: Record<string, StrokeData>) {
  const loadData = vi.fn((c: string) => Promise.resolve(known[c]));
  const destroy = vi.fn();
  const animator = vi.fn<StrokeAnimator>(() => Promise.resolve({ destroy }));
  const user = userEvent.setup();
  return { loadData, animator, destroy, user };
}

describe('StrokeOrderHint', () => {
  it('is closed by default and loads nothing until opened', () => {
    const { loadData, animator } = setup({});
    render(<StrokeOrderHint hanzi="你好" loadData={loadData} animator={animator} />);
    const toggle = screen.getByRole('button', { name: 'Show stroke order' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(loadData).not.toHaveBeenCalled();
  });

  it('animates every character of the word with its stroke count, and hides again', async () => {
    const { loadData, animator, destroy, user } = setup({ 你: data(7), 好: data(6) });
    render(<StrokeOrderHint hanzi="你好" loadData={loadData} animator={animator} />);
    await user.click(screen.getByRole('button', { name: 'Show stroke order' }));

    const list = screen.getByRole('list', { name: 'Stroke order' });
    expect(await screen.findByText('你: 7 strokes')).toBeInTheDocument();
    expect(await screen.findByText('好: 6 strokes')).toBeInTheDocument();
    expect(list.children).toHaveLength(2);
    await waitFor(() => {
      expect(animator).toHaveBeenCalledTimes(2);
    });
    expect(animator.mock.calls.map(([, character]) => character)).toEqual(['你', '好']);
    expect(animator.mock.calls[0]?.[3]).toMatchObject({ reducedMotion: false });

    await user.click(screen.getByRole('button', { name: 'Hide stroke order' }));
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it('draws the animation again in the new colours when the theme changes', async () => {
    const { loadData, animator, destroy, user } = setup({ 一: data(1) });
    render(<StrokeOrderHint hanzi="一" loadData={loadData} animator={animator} />);
    await user.click(screen.getByRole('button', { name: 'Show stroke order' }));
    await waitFor(() => {
      expect(animator).toHaveBeenCalledTimes(1);
    });

    document.documentElement.setAttribute('data-theme', 'dark');
    await waitFor(() => {
      expect(animator).toHaveBeenCalledTimes(2);
    });
    expect(destroy).toHaveBeenCalledTimes(1);
    document.documentElement.removeAttribute('data-theme');
  });

  it('says when a character has no stroke data, and shows it plainly', async () => {
    const { loadData, animator, user } = setup({ 一: data(1) });
    render(<StrokeOrderHint hanzi="一𠀀" loadData={loadData} animator={animator} />);
    await user.click(screen.getByRole('button', { name: 'Show stroke order' }));
    expect(await screen.findByText('一: 1 stroke')).toBeInTheDocument();
    expect(await screen.findByText('𠀀: stroke order not available')).toBeInTheDocument();
    expect(animator).toHaveBeenCalledTimes(1);
  });

  it('falls back to the plain character when the animator fails', async () => {
    const { loadData, user } = setup({ 一: data(1) });
    const failing: StrokeAnimator = () => Promise.reject(new Error('chunk failed'));
    render(<StrokeOrderHint hanzi="一" loadData={loadData} animator={failing} />);
    await user.click(screen.getByRole('button', { name: 'Show stroke order' }));
    expect(await screen.findByText('一: stroke order not available')).toBeInTheDocument();
  });

  it('cleans up an animation that finishes starting after the hint was closed', async () => {
    const { loadData, user } = setup({ 一: data(1) });
    const destroy = vi.fn();
    let finish: (() => void) | undefined;
    const slow: StrokeAnimator = () =>
      new Promise((resolve) => {
        finish = () => {
          resolve({ destroy });
        };
      });
    render(<StrokeOrderHint hanzi="一" loadData={loadData} animator={slow} />);
    await user.click(screen.getByRole('button', { name: 'Show stroke order' }));
    await waitFor(() => {
      expect(finish).toBeDefined();
    });
    await user.click(screen.getByRole('button', { name: 'Hide stroke order' }));
    finish?.();
    await waitFor(() => {
      expect(destroy).toHaveBeenCalledTimes(1);
    });
  });
});
