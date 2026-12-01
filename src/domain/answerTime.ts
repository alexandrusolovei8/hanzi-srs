// Answer time of one card (SPEC §5 "Review session"): only the time the page was visible counts,
// and the result is capped at MAX_ANSWER_MS. Pure: the caller passes every instant.
// M4b SKELETON: pause/resume and the cap are stubs; see the TODO(M4b) markers.

/** Anki's default maximum answer time. */
export const MAX_ANSWER_MS = 60_000;

export interface AnswerTimer {
  /** Visible time accumulated before the current visible stretch. */
  readonly accumulatedMs: number;
  /** Start of the current visible stretch; undefined while the page is hidden. */
  readonly visibleSince: number | undefined;
}

/** A card was shown at `now` with the page visible. */
export function startAnswerTimer(now: number): AnswerTimer {
  return { accumulatedMs: 0, visibleSince: now };
}

/** The page became hidden at `now`. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
export function pauseAnswerTimer(timer: AnswerTimer, _now: number): AnswerTimer {
  // TODO(M4b): stop counting. Stub: keeps counting (the M4a behavior).
  return timer;
}

/** The page became visible again at `now`. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
export function resumeAnswerTimer(timer: AnswerTimer, _now: number): AnswerTimer {
  // TODO(M4b): start a new visible stretch. Stub: no-op.
  return timer;
}

/** Visible time until `now`, capped at MAX_ANSWER_MS. */
export function answerElapsed(timer: AnswerTimer, now: number): number {
  // TODO(M4b): only visible stretches, capped. Stub: wall time since the first start.
  return timer.accumulatedMs + (now - (timer.visibleSince ?? now));
}
