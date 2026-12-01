// Answer time of one card (SPEC §5 "Review session"): only the time the page was visible counts,
// and the result is capped at MAX_ANSWER_MS. Pure: the caller passes every instant.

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

/** The page became hidden at `now`. Pausing a paused timer changes nothing. */
export function pauseAnswerTimer(timer: AnswerTimer, now: number): AnswerTimer {
  if (timer.visibleSince === undefined) return timer;
  return {
    accumulatedMs: timer.accumulatedMs + Math.max(0, now - timer.visibleSince),
    visibleSince: undefined,
  };
}

/** The page became visible again at `now`. Resuming a running timer changes nothing. */
export function resumeAnswerTimer(timer: AnswerTimer, now: number): AnswerTimer {
  return timer.visibleSince === undefined ? { ...timer, visibleSince: now } : timer;
}

/** Visible time until `now`, capped at MAX_ANSWER_MS (never negative). */
export function answerElapsed(timer: AnswerTimer, now: number): number {
  const running = timer.visibleSince === undefined ? 0 : Math.max(0, now - timer.visibleSince);
  return Math.min(MAX_ANSWER_MS, timer.accumulatedMs + running);
}
