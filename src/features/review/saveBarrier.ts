// Coordinates the pending-rating save with data operations (SPEC §5 "Review session"): the save can
// still be running after the review screen is gone (it started on unmount or on pagehide), so the
// App waits for it before showing a screen that reads or replaces data (home counts, export, merge,
// restore, "Undo merge", CSV import). One barrier per app.

/** How a tracked save ended. */
export type SaveOutcome = 'saved' | 'failed';

export interface SaveBarrier {
  /** Registers a save in flight. A rejected promise counts as 'failed'. */
  track(save: Promise<SaveOutcome>): void;
  /**
   * Resolves when every tracked save has settled (succeeded or failed): undefined when nothing was
   * tracked since the last call, 'failed' if any of those saves failed, otherwise 'saved'. Never
   * rejects.
   */
  settled(): Promise<SaveOutcome | undefined>;
  /** True when nothing was tracked since the last settled() call (nothing to wait for). */
  idle(): boolean;
}

/** Shown by the App when the last save failed after the review screen was left. */
export const LAST_RATING_NOT_SAVED = 'Your last rating could not be saved.';

export function createSaveBarrier(): SaveBarrier {
  let inFlight: Promise<SaveOutcome>[] = [];
  return {
    track(save) {
      inFlight.push(save.catch((): SaveOutcome => 'failed'));
    },
    async settled() {
      if (inFlight.length === 0) return undefined;
      // Saves tracked while waiting are waited for too.
      const outcomes: SaveOutcome[] = [];
      while (inFlight.length > 0) {
        const batch = inFlight;
        inFlight = [];
        outcomes.push(...(await Promise.all(batch)));
      }
      return outcomes.includes('failed') ? 'failed' : 'saved';
    },
    idle() {
      return inFlight.length === 0;
    },
  };
}
