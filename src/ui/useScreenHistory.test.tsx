import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useScreenHistory } from './useScreenHistory.ts';

type Screen = 'home' | 'backup' | 'restore' | 'settings';

const render = () => renderHook(() => useScreenHistory<Screen>('home'));
const stack = () => (window.history.state as { screens?: Screen[] } | null)?.screens ?? [];

/** Lets a pending history traversal (and its popstate) happen. */
const traversal = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

describe('useScreenHistory', () => {
  beforeEach(() => {
    window.history.replaceState(null, '');
  });

  it('pushes an entry per screen, and the browser back button walks them down to home', async () => {
    const { result } = render();
    act(() => {
      result.current.navigate('backup');
    });
    act(() => {
      result.current.navigate('restore');
    });
    expect(result.current.screen).toBe('restore');
    expect(stack()).toEqual(['backup', 'restore']);

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(result.current.screen).toBe('backup');
    });
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(result.current.screen).toBe('home');
    });
  });

  it('going home from the app pops its entries, so none is left behind', async () => {
    const { result } = render();
    act(() => {
      result.current.navigate('backup');
    });
    act(() => {
      result.current.navigate('restore');
    });
    act(() => {
      result.current.navigate('home');
    });
    expect(result.current.screen).toBe('home');
    await traversal();
    expect(stack()).toEqual([]);
  });

  it('back() returns to the screen below, and navigating to the current one does nothing', async () => {
    const { result } = render();
    act(() => {
      result.current.navigate('settings');
    });
    act(() => {
      result.current.navigate('settings');
    });
    expect(stack()).toEqual(['settings']);
    act(() => {
      result.current.back();
    });
    expect(result.current.screen).toBe('home');
    await traversal();
    expect(stack()).toEqual([]);
  });

  it('a screen opened before the traversal ends still gets its entry', async () => {
    const { result } = render();
    act(() => {
      result.current.navigate('backup');
    });
    act(() => {
      result.current.navigate('home');
      result.current.navigate('settings');
    });
    expect(result.current.screen).toBe('settings');
    await traversal();
    expect(result.current.screen).toBe('settings');
    expect(stack()).toEqual(['settings']);
  });

  it('starts at home after a reload that kept an old entry', () => {
    window.history.replaceState({ screens: ['settings'] }, '');
    const { result } = render();
    expect(result.current.screen).toBe('home');
    expect(stack()).toEqual([]);
  });
});
