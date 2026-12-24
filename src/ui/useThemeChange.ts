import { useEffect } from 'react';

/**
 * Calls `onChange` when the app's colours change: the system switches between light and dark, or
 * the theme is picked in Settings (`data-theme` on <html>). For drawings that copy a CSS colour
 * once (canvas, SVG) and do not follow it by themselves. `onChange` must be stable.
 */
export function useThemeChange(onChange: () => void): void {
  useEffect(() => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    // Older WebKit and jsdom have no matchMedia.
    const { matchMedia } = window as Partial<Pick<Window, 'matchMedia'>>;
    const scheme =
      typeof matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : undefined;
    scheme?.addEventListener('change', onChange);
    return () => {
      observer.disconnect();
      scheme?.removeEventListener('change', onChange);
    };
  }, [onChange]);
}
