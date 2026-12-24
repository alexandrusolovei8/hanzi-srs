import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createThemeControl, PAPER_COLOR, THEME_STORAGE_KEY, themeControl } from './theme.ts';

const html = () => document.documentElement;
const metaColors = () =>
  [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content);

beforeEach(() => {
  document.head.innerHTML = (['light', 'dark'] as const)
    .map((s) => `<meta name="theme-color" data-scheme="${s}" content="${PAPER_COLOR[s]}">`)
    .join('');
});

afterEach(() => {
  window.localStorage.clear();
  delete html().dataset['theme'];
  document.head.innerHTML = '';
});

describe('themeControl', () => {
  it('follows the system until a choice is made', () => {
    expect(themeControl.read()).toBe('system');
  });

  it('applies and remembers a forced theme', () => {
    themeControl.set('dark');
    expect(html().dataset['theme']).toBe('dark');
    expect(metaColors()).toEqual([PAPER_COLOR.dark, PAPER_COLOR.dark]);
    expect(themeControl.read()).toBe('dark');
  });

  it('gives the system back', () => {
    themeControl.set('light');
    themeControl.set('system');
    expect(html().dataset['theme']).toBeUndefined();
    expect(metaColors()).toEqual([PAPER_COLOR.light, PAPER_COLOR.dark]);
    expect(themeControl.read()).toBe('system');
  });

  it('ignores a stored value it does not know', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(themeControl.read()).toBe('system');
  });

  it('still applies the theme when storage is blocked', () => {
    const blocked = createThemeControl({
      storage: () => {
        throw new Error('blocked');
      },
      document: () => document,
    });
    expect(blocked.read()).toBe('system');
    blocked.set('dark');
    expect(html().dataset['theme']).toBe('dark');
  });
});
