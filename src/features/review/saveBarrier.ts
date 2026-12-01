// Coordinates the pending-rating save with data operations (SPEC §5 "Review session"): the save can
// still be running after the review screen is gone, so export, merge, restore, "Undo merge", CSV
// import and the home counts wait until it has settled. One barrier per app (created in App).
// M4b SKELETON: the barrier is a stub; see the TODO(M4b) markers.

/** How the last tracked save ended. */
export type SaveOutcome = 'saved' | 'failed';

export interface SaveBarrier {
  /** Registers a save in flight. A newer save replaces the older one as "the last". */
  track(save: Promise<SaveOutcome>): void;
  /**
   * Resolves when every tracked save has settled (succeeded or failed): undefined when nothing was
   * tracked since the last call, otherwise the outcome of the last save. Never rejects.
   */
  settled(): Promise<SaveOutcome | undefined>;
}

/** Shown by the waiting screens when the last save failed. */
export const LAST_RATING_NOT_SAVED = 'Your last rating could not be saved.';

export function createSaveBarrier(): SaveBarrier {
  return {
    track() {
      // TODO(M4b): remember the save. Stub: ignored (ratings are saved at once, as in M4a).
    },
    settled() {
      // TODO(M4b): wait for tracked saves. Stub: nothing to wait for.
      return Promise.resolve(undefined);
    },
  };
}
