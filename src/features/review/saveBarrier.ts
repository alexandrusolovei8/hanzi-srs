// Coordinates the pending rating with data operations (SPEC §5 "Review session"): the review screen
// tracks each pending rating from the moment it is created until it is saved, undone or lost, so
// the App can wait for it before showing a screen that reads or replaces data (home counts, export,
// merge, restore, "Undo merge", CSV import). One barrier per app.

/**
 * How a tracked rating ended: saved; discarded on purpose (Undo, "Discard rating"); or failed (not
 * saved and not discarded: refused as stale, or the save failed with no screen left to retry it).
 */
export type SaveOutcome = 'saved' | 'discarded' | 'failed';

export interface SaveBarrier {
  /** Registers a pending rating until it ends. A rejected promise counts as 'failed'. */
  track(save: Promise<SaveOutcome>): void;
  /**
   * Resolves when every tracked rating has ended: undefined when nothing was tracked since the
   * last call, 'failed' if any of them failed, otherwise 'saved' (nothing was lost). Never rejects.
   */
  settled(): Promise<'saved' | 'failed' | undefined>;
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
