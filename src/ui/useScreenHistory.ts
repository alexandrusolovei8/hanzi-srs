import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Screen switching backed by the browser history, without a router or URLs: opening a screen
 * pushes an entry, so the back button and the iPhone swipe-back return to the previous screen
 * instead of leaving the app. The entry's state holds the stack of screens above home.
 */
function stackOf(state: unknown): readonly string[] {
  const screens = (state as { readonly screens?: unknown } | null)?.screens;
  return Array.isArray(screens) ? (screens as string[]) : [];
}

export interface ScreenHistory<S> {
  readonly screen: S;
  /** The screen `back` returns to. */
  readonly previous: S;
  /** Shows `target`. Home, or a screen already below this one, pops the entries above it. */
  readonly navigate: (target: S) => void;
  /** One screen back: the same as the browser's back button. */
  readonly back: () => void;
}

export function useScreenHistory<S extends string>(home: S): ScreenHistory<S> {
  const [stack, setStack] = useState<readonly S[]>([]);
  const stackRef = useRef<readonly S[]>(stack);
  /**
   * True between history.go() and its popstate (traversal is asynchronous). Entries are not pushed
   * meanwhile: the history is brought in line with the screen once the traversal ends.
   */
  const poppingRef = useRef(false);

  const show = useCallback((next: readonly S[]) => {
    stackRef.current = next;
    setStack(next);
  }, []);

  useEffect(() => {
    // A reload keeps the entry's state but starts at home: forget the old stack.
    if (stackOf(window.history.state).length > 0 && stackRef.current.length === 0) {
      window.history.replaceState({ screens: [] }, '');
    }
    const onPopState = (event: PopStateEvent) => {
      const popped = stackOf(event.state) as readonly S[];
      if (!poppingRef.current) {
        show(popped);
        return;
      }
      poppingRef.current = false;
      // Screens opened while the traversal was on its way are pushed now.
      stackRef.current.slice(popped.length).forEach((_, i) => {
        window.history.pushState({ screens: stackRef.current.slice(0, popped.length + i + 1) }, '');
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [show]);

  const navigate = useCallback(
    (target: S) => {
      const current = stackRef.current;
      if (target === (current.at(-1) ?? home)) return;
      const keep = target === home ? 0 : current.indexOf(target) + 1;
      if (target === home || keep > 0) {
        show(current.slice(0, keep));
        if (!poppingRef.current) {
          const depth = stackOf(window.history.state).length;
          if (depth > keep) {
            poppingRef.current = true;
            window.history.go(keep - depth);
          }
        }
        return;
      }
      const next = [...current, target];
      show(next);
      if (!poppingRef.current) window.history.pushState({ screens: next }, '');
    },
    [home, show],
  );

  const back = useCallback(() => {
    navigate(stackRef.current.at(-2) ?? home);
  }, [home, navigate]);

  return { screen: stack.at(-1) ?? home, previous: stack.at(-2) ?? home, navigate, back };
}
