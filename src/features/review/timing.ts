// Review screen timings (SPEC §5 "Review session"). Screens take them as props so tests can shorten
// them; these are the defaults.

/** How long a rating stays pending (undoable) before it is saved. */
export const UNDO_WINDOW_MS = 5_000;

/** Buttons stay disabled this long after a new card appears, so a double tap cannot land on it. */
export const TAP_GUARD_MS = 400;
