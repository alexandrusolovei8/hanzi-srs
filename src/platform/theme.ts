// Light / dark / system. The choice is device-local (localStorage, not in backups): it sets
// data-theme on <html>, which index.css reads, and the colour of the browser's own bars.
export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_STORAGE_KEY = 'hanzi-srs.theme';

/** --color-paper of each scheme (index.css), as the theme-color metas of index.html need it. */
export const PAPER_COLOR = { light: '#f1f9f3', dark: '#0e1915' } as const;

export interface ThemeControl {
  /** The stored choice; 'system' when there is none or storage is blocked. */
  read(): ThemePreference;
  /** Applies the choice to the page and remembers it (best effort). */
  set(preference: ThemePreference): void;
}

interface ThemeEnv {
  /** Accessing localStorage itself can throw (blocked storage). */
  readonly storage: () => Pick<Storage, 'getItem' | 'setItem'>;
  readonly document: () => Document;
}

function apply(page: Document, preference: ThemePreference): void {
  const root = page.documentElement;
  if (preference === 'system') delete root.dataset['theme'];
  else root.dataset['theme'] = preference;
  for (const meta of page.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.dataset['scheme'] === 'dark' ? 'dark' : 'light';
    meta.content = PAPER_COLOR[preference === 'system' ? own : preference];
  }
}

export function createThemeControl(env: ThemeEnv): ThemeControl {
  return {
    read() {
      try {
        const stored = env.storage().getItem(THEME_STORAGE_KEY);
        return stored === 'light' || stored === 'dark' ? stored : 'system';
      } catch {
        return 'system';
      }
    },
    set(preference) {
      apply(env.document(), preference);
      try {
        env.storage().setItem(THEME_STORAGE_KEY, preference);
      } catch {
        // The choice still holds until the app is closed.
      }
    },
  };
}

export const themeControl = createThemeControl({
  storage: () => window.localStorage,
  document: () => document,
});
