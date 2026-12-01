import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  answerElapsed,
  pauseAnswerTimer,
  resumeAnswerTimer,
  startAnswerTimer,
  type AnswerTimer,
} from '../../domain/answerTime.ts';
import type { Grade } from '../../domain/card.ts';
import type { Clock } from '../../domain/clock.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import type { PendingRating } from '../../domain/pending.ts';
import {
  DEFAULT_SCHEDULER_SETTINGS,
  type Scheduler,
  type SchedulerFactory,
} from '../../domain/scheduler.ts';
import type { SessionSummary } from '../../domain/session.ts';
import type {
  RepoError,
  Repositories,
  ReviewReadOptions,
  ReviewState,
} from '../../db/repositories/index.ts';
import { BIG_BUTTON, GRADE_LABEL, GRADES } from '../../ui/grades.ts';
import { reviewLimitMessage } from '../../ui/reviewLimit.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { answerAnnouncement } from '../writing/announce.ts';
import { StudyCard } from '../writing/StudyCard.tsx';
import type { SaveBarrier, SaveOutcome } from './saveBarrier.ts';
import { TAP_GUARD_MS, UNDO_WINDOW_MS } from './timing.ts';

// ts-fsrs itself is only downloaded when the factory is first called (lazy chunk).
const defaultSchedulerFactory = createTsFsrsSchedulerFactory();

export interface ReviewScreenProps {
  readonly review: Repositories['review'];
  readonly clock: Clock;
  readonly timeZone: string;
  /** Back to home. The session is kept: reopening the screen resumes it. */
  readonly onHome: () => void;
  /** Injectable for tests; ts-fsrs by default. */
  readonly schedulerFactory?: SchedulerFactory | undefined;
  /** Tracks the pending-rating save so the App can wait for it (SPEC §5 "Review session"). */
  readonly saveBarrier?: SaveBarrier | undefined;
  /** How long a rating stays pending (undoable) before it is saved; tests shorten it. */
  readonly undoWindowMs?: number | undefined;
  /** Buttons stay disabled this long after a new card appears (double-tap guard). */
  readonly tapGuardMs?: number | undefined;
}

const LOAD_FAILED = 'The cards could not be loaded from this device.';
const NEXT_NOT_LOADED = 'The next card could not be loaded.';
const STALE = 'This card changed elsewhere; your rating was not saved.';
const SAVE_FAILED = 'Your rating could not be saved on this device. Try again.';

function describeRateError(error: RepoError): string {
  switch (error.kind) {
    case 'not-found':
      return 'This card no longer exists. Showing the next one.';
    case 'stale':
      return STALE;
    case 'scheduler':
      return 'This card could not be scheduled. Try again, or skip it by going home.';
    default:
      return 'The rating could not be saved on this device. Try again.';
  }
}

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${String(seconds)} s` : `${String(Math.round(seconds / 60))} min`;
}

function remainingText(state: ReviewState): string {
  const n = state.queue.cards.length;
  return n === 1 ? '1 card left.' : `${String(n)} cards left.`;
}

/** A rating in its undo window (SPEC §5 "Review session"), and where its save stands. */
interface Pending {
  readonly rating: PendingRating;
  readonly grade: Grade;
  /** waiting: undoable; saving: the save runs (no Undo); failed: kept, shown with "Try again". */
  readonly status: 'waiting' | 'saving' | 'failed';
}

/**
 * One card at a time: hanzi → "Show answer" → pinyin + meaning → Again/Hard/Good/Easy.
 * A rating stays pending for a few seconds ("Undo"), then it is saved; it is also saved by the next
 * rating, Back/Done, leaving the screen and the page becoming hidden. The session lives in the
 * database, so leaving or closing the app resumes it (a pending rating can be lost if the system
 * ends the app before its save completes).
 */
export default function ReviewScreen({
  review,
  clock,
  timeZone,
  onHome,
  schedulerFactory = defaultSchedulerFactory,
  saveBarrier,
  undoWindowMs = UNDO_WINDOW_MS,
  tapGuardMs = TAP_GUARD_MS,
}: ReviewScreenProps) {
  const id = useId();
  const [state, setState] = useState<ReviewState>();
  const [scheduler, setScheduler] = useState<Scheduler>();
  const [schedulerFailed, setSchedulerFailed] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  /** The queue could not be loaded; shown with a "Try again" button instead of a card. */
  const [loadError, setLoadError] = useState<string>();
  const [announcement, setAnnouncement] = useState('');
  // A ref, not only state: two taps in the same frame both see `saving === false`.
  const savingRef = useRef(false);
  /** Visible answer time of the card on screen (SPEC §5 "Review session": answer time). */
  const timerRef = useRef<AnswerTimer>(startAnswerTimer(0));
  /**
   * Double-tap guard: true for tapGuardMs after a card appears, so the second tap of a double tap
   * on a grade cannot land on the next card's "Show answer" (same place on screen). Buttons get
   * aria-disabled and ignore taps meanwhile, without dimming for such a short time.
   */
  const [guarded, setGuarded] = useState(false);
  /** Bumped every time a card is shown, to restart the guard even for the same card. */
  const [shownCount, setShownCount] = useState(0);

  /** The pending rating: a ref for the handlers (always current), state to render it. */
  const pendingRef = useRef<Pending | undefined>(undefined);
  const [pending, setPendingState] = useState<Pending>();
  const setPending = useCallback((next: Pending | undefined) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);
  /** The save in flight, so every trigger (timeout, Back, pagehide…) shares one save. */
  const commitRef = useRef<Promise<boolean> | undefined>(undefined);
  /** Undo countdown: deadline while running, time left while paused (Undo has the focus). */
  const countdownRef = useRef<{
    timer?: ReturnType<typeof setTimeout> | undefined;
    deadline: number;
    left: number;
  }>({ deadline: 0, left: 0 });

  const show = useCallback(
    (next: ReviewState) => {
      setState(next);
      setRevealed(false);
      timerRef.current = startAnswerTimer(clock.now());
      if (document.visibilityState === 'hidden') {
        timerRef.current = pauseAnswerTimer(timerRef.current, clock.now());
      }
      setGuarded(tapGuardMs > 0);
      setShownCount((n) => n + 1);
    },
    [clock, tapGuardMs],
  );

  useEffect(() => {
    // show() raised the guard; release it once the card has been on screen for tapGuardMs.
    if (shownCount === 0 || tapGuardMs <= 0) return;
    const timer = setTimeout(() => {
      setGuarded(false);
    }, tapGuardMs);
    return () => {
      clearTimeout(timer);
    };
  }, [shownCount, tapGuardMs]);

  /** Loads the queue, seeing the pending rating (if any) as saved. */
  const load = useCallback(
    (options: Omit<ReviewReadOptions, 'pending'> = {}) =>
      review.load(timeZone, undefined, { ...options, pending: pendingRef.current?.rating }),
    [review, timeZone],
  );

  const reload = useCallback(
    async (options: Omit<ReviewReadOptions, 'pending'> = {}) => {
      const next = await load(options);
      show(next);
      return next;
    },
    [load, show],
  );

  useEffect(() => {
    let active = true;
    load().then(
      (next) => {
        if (active) show(next);
      },
      () => {
        if (active) setLoadError(LOAD_FAILED);
      },
    );
    return () => {
      active = false;
    };
  }, [load, show]);

  // The scheduler uses the desired retention from Settings, known once the queue has loaded.
  const desiredRetention = state?.settings.desiredRetention;
  useEffect(() => {
    let active = true;
    if (desiredRetention === undefined) return;
    void schedulerFactory({ ...DEFAULT_SCHEDULER_SETTINGS, desiredRetention }).then((result) => {
      if (!active) return;
      if (result.ok) setScheduler(result.value);
      else setSchedulerFailed(true);
    });
    return () => {
      active = false;
    };
  }, [schedulerFactory, desiredRetention]);

  // Only learning cards left: come back automatically when the next one is due.
  const waitUntil = state?.queue.waitUntil;
  useEffect(() => {
    if (waitUntil === undefined) return;
    const timer = setTimeout(
      () => {
        reload().catch(() => {
          setLoadError(LOAD_FAILED);
        });
      },
      Math.max(0, waitUntil - clock.now()) + 1000,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [waitUntil, clock, reload]);

  function stopCountdown() {
    clearTimeout(countdownRef.current.timer);
    countdownRef.current.timer = undefined;
  }

  /**
   * Saves the pending rating, if any. Resolves true when nothing is left pending (saved, or
   * dropped because the card changed elsewhere), false when the save failed (the rating is kept
   * pending, with "Try again"). Concurrent calls share one save.
   */
  const commitPending = useCallback((): Promise<boolean> => {
    const current = pendingRef.current;
    if (current === undefined) return Promise.resolve(true);
    if (commitRef.current) return commitRef.current;
    clearTimeout(countdownRef.current.timer);
    countdownRef.current.timer = undefined;
    setPending({ ...current, status: 'saving' });
    let outcome: SaveOutcome = 'failed';
    const run = async (): Promise<boolean> => {
      let result;
      try {
        result = await review.commit(current.rating);
      } catch {
        result = undefined;
      }
      if (result?.ok) {
        outcome = 'saved';
        setPending(undefined);
        return true;
      }
      if (result && (result.error.kind === 'stale' || result.error.kind === 'not-found')) {
        // The card changed in the database: the rating is dropped, the queue shows the truth.
        setPending(undefined);
        setError(STALE);
        try {
          await reload();
        } catch {
          setLoadError(LOAD_FAILED);
        }
        return true;
      }
      setPending({ ...current, status: 'failed' });
      setError(SAVE_FAILED);
      return false;
    };
    const promise = run().finally(() => {
      commitRef.current = undefined;
    });
    commitRef.current = promise;
    saveBarrier?.track(promise.then(() => outcome));
    return promise;
  }, [review, reload, saveBarrier, setPending]);

  function startCountdown(ms: number) {
    stopCountdown();
    countdownRef.current.deadline = clock.now() + ms;
    countdownRef.current.left = ms;
    countdownRef.current.timer = setTimeout(() => {
      void commitPending();
    }, ms);
  }

  /** The Undo button has the focus: the countdown pauses with the time it had left. */
  function pauseCountdown() {
    if (countdownRef.current.timer === undefined) return;
    countdownRef.current.left = Math.max(0, countdownRef.current.deadline - clock.now());
    stopCountdown();
  }

  function resumeCountdown() {
    if (pendingRef.current?.status !== 'waiting' || countdownRef.current.timer !== undefined) {
      return;
    }
    startCountdown(countdownRef.current.left);
  }

  // Save the pending rating when the page is hidden or unloaded, and when the screen unmounts.
  useEffect(() => {
    const onVisibility = () => {
      timerRef.current =
        document.visibilityState === 'hidden'
          ? pauseAnswerTimer(timerRef.current, clock.now())
          : resumeAnswerTimer(timerRef.current, clock.now());
      if (document.visibilityState === 'hidden') void commitPending();
    };
    const onPageHide = () => {
      void commitPending();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [clock, commitPending]);

  const commitOnUnmount = useRef(commitPending);
  useEffect(() => {
    commitOnUnmount.current = commitPending;
  }, [commitPending]);
  useEffect(
    () => () => {
      void commitOnUnmount.current();
    },
    [],
  );

  async function handleRate(grade: Grade) {
    const current = state?.current;
    if (!current || !scheduler || savingRef.current || guarded) return;
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      // At most one rating is pending: the previous one is saved first.
      if (!(await commitPending())) return;
      let result;
      try {
        result = await review.prepare(
          scheduler,
          current.card,
          grade,
          answerElapsed(timerRef.current, clock.now()),
        );
      } catch {
        setError(describeRateError({ kind: 'write-failed', message: '' }));
        return;
      }
      if (!result.ok) {
        setError(describeRateError(result.error));
        if (result.error.kind === 'not-found' || result.error.kind === 'stale') {
          await reloadOrReport(LOAD_FAILED);
        }
        return;
      }
      setPending({ rating: result.value, grade, status: 'waiting' });
      startCountdown(undoWindowMs);
      // The card must not stay on screen: the queue now sees it as rated.
      setState(undefined);
      const next = await reloadOrReport(NEXT_NOT_LOADED);
      if (next) {
        setAnnouncement(
          next.current
            ? `Rated ${GRADE_LABEL[grade]} · Undo. ${remainingText(next)}`
            : `Rated ${GRADE_LABEL[grade]} · Undo.`,
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleUndo() {
    const current = pendingRef.current;
    if (current?.status !== 'waiting' || guarded) return;
    stopCountdown();
    setPending(undefined);
    setError(undefined);
    // Nothing was written: the card comes back with its answer hidden.
    const next = await reloadOrReport(LOAD_FAILED, { preferCardId: current.rating.card.id });
    if (next) setAnnouncement(`Rating undone. ${remainingText(next)}`);
  }

  async function retrySave() {
    setError(undefined);
    await commitPending();
  }

  function handleReveal({ current }: ReviewState) {
    if (!current || guarded) return;
    setRevealed(true);
    setAnnouncement(answerAnnouncement(current));
  }

  /** Reloads the queue; on failure shows `message` with a retry instead of a card. */
  async function reloadOrReport(
    message: string,
    options: Omit<ReviewReadOptions, 'pending'> = {},
  ): Promise<ReviewState | undefined> {
    setLoadError(undefined);
    try {
      return await reload(options);
    } catch {
      setLoadError(message);
      return undefined;
    }
  }

  async function handleDone() {
    setError(undefined);
    if (!(await commitPending())) return;
    try {
      await review.finishSession();
    } catch {
      setError('The session could not be closed. Try again.');
      return;
    }
    onHome();
  }

  /** Back from the "Session complete" summary ends the session like "Done"; otherwise it resumes. */
  async function handleBack() {
    // Back waits for the pending save and stays on the screen if it fails.
    if (!(await commitPending())) return;
    const finished =
      state !== undefined &&
      !state.current &&
      state.queue.waitUntil === undefined &&
      state.summary.reviews > 0;
    if (finished) void handleDone();
    else onHome();
  }

  const titleId = `${id}-title`;
  const counts = state?.queue.counts;
  const undoable = pending?.status === 'waiting';

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Review" titleId={titleId} onBack={() => void handleBack()}>
        {counts && state.current && (
          <p
            className="flex gap-3 text-sm font-semibold tabular-nums"
            aria-label={`${String(counts.new)} new, ${String(counts.learning)} learning, ${String(counts.review)} to review`}
          >
            <span className="text-sky-700 dark:text-sky-400">{counts.new}</span>
            <span className="text-red-700 dark:text-red-400">{counts.learning}</span>
            <span className="text-green-700 dark:text-green-400">{counts.review}</span>
          </p>
        )}
      </ScreenHeader>

      {state?.topic && (
        <p className="-mt-2 truncate text-sm text-neutral-600 dark:text-neutral-400">
          Topic: {state.topic.name}
        </p>
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {schedulerFailed && (
        <p role="alert" className="rounded-lg border-2 border-red-700 p-3">
          The scheduler could not be loaded. Check your connection and reopen the app.
        </p>
      )}
      {error && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border-2 border-red-700 p-3">
          <p>{error}</p>
          {pending?.status === 'failed' && (
            <button
              type="button"
              onClick={() => void retrySave()}
              className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
            >
              Try again
            </button>
          )}
        </div>
      )}

      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border-2 border-red-700 p-3">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => void reloadOrReport(LOAD_FAILED)}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Try again
          </button>
        </div>
      )}

      {!state && !loadError && <p role="status">Loading cards…</p>}

      {pending && pending.status !== 'failed' && (
        // The notice itself is announced by the status region above; it never takes the focus.
        <div className="flex items-center justify-between gap-3 rounded-lg bg-neutral-100 px-3 py-1 dark:bg-neutral-800">
          <p>Rated {GRADE_LABEL[pending.grade]}</p>
          {undoable && (
            <button
              type="button"
              aria-disabled={guarded || undefined}
              onClick={() => void handleUndo()}
              onFocus={pauseCountdown}
              onBlur={resumeCountdown}
              className="min-h-11 min-w-16 touch-manipulation rounded-lg px-3 font-semibold text-red-700 dark:text-red-400"
            >
              Undo
            </button>
          )}
        </div>
      )}

      {state?.current && (
        <>
          <StudyCard item={state.current} revealed={revealed} />

          <div className="mt-auto">
            {revealed ? (
              <div
                role="group"
                aria-label="How well did you remember?"
                className="grid grid-cols-4 gap-2"
              >
                {GRADES.map(({ grade, label, className }) => (
                  <button
                    key={grade}
                    type="button"
                    disabled={saving || !scheduler}
                    aria-disabled={guarded || undefined}
                    onClick={() => void handleRate(grade)}
                    className={`${BIG_BUTTON} ${className}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <button
                type="button"
                // Not `disabled`: the guard is too short to dim the button; taps are ignored.
                aria-disabled={guarded || undefined}
                onClick={() => {
                  handleReveal(state);
                }}
                className={`${BIG_BUTTON} bg-neutral-800 dark:bg-neutral-200 dark:text-neutral-900`}
              >
                Show answer
              </button>
            )}
          </div>
        </>
      )}

      {state && !state.current && (
        <EmptyQueue
          state={state}
          now={clock.now()}
          onRefresh={() => void reloadOrReport(LOAD_FAILED)}
          onHome={() => void handleBack()}
          onDone={() => void handleDone()}
        />
      )}
    </section>
  );
}

function EmptyQueue({
  state,
  now,
  onRefresh,
  onHome,
  onDone,
}: {
  readonly state: ReviewState;
  readonly now: number;
  readonly onRefresh: () => void;
  readonly onHome: () => void;
  readonly onDone: () => void;
}) {
  const { waitUntil, reviewLimitReached } = state.queue;
  const reviewed = state.summary.reviews > 0;
  const limitNote = reviewLimitReached !== undefined && (
    <p className="font-medium">{reviewLimitMessage(reviewLimitReached)}</p>
  );

  if (waitUntil !== undefined) {
    const minutes = Math.max(1, Math.ceil((waitUntil - now) / 60_000));
    return (
      <div className="flex flex-1 flex-col gap-4">
        <div className="flex flex-1 flex-col justify-center gap-3 text-center">
          <h2 className="text-2xl font-bold">Only learning cards are left</h2>
          {limitNote}
          <p>
            The next one is due in {minutes} min. Stay here and it will appear, or come back later.
          </p>
          {reviewed && <Summary summary={state.summary} />}
        </div>
        <button type="button" onClick={onRefresh} className={`${BIG_BUTTON} bg-red-700`}>
          Check again
        </button>
        <button
          type="button"
          onClick={onHome}
          className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
        >
          Home
        </button>
      </div>
    );
  }

  if (reviewed) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        <div className="flex flex-1 flex-col justify-center gap-3 text-center">
          <h2 className="text-2xl font-bold">Session complete</h2>
          {limitNote}
          <Summary summary={state.summary} />
        </div>
        <button type="button" onClick={onDone} className={`${BIG_BUTTON} bg-red-700`}>
          Done
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-1 flex-col justify-center gap-3 text-center">
        <h2 className="text-2xl font-bold">Nothing to review right now</h2>
        <p>All cards are done for today. Come back tomorrow, or import more words.</p>
        {limitNote}
      </div>
      <button type="button" onClick={onHome} className={`${BIG_BUTTON} bg-red-700`}>
        Home
      </button>
    </div>
  );
}

function Summary({ summary }: { readonly summary: SessionSummary }) {
  return (
    <dl className="mx-auto grid grid-cols-2 gap-x-6 gap-y-1 text-left" aria-label="Session summary">
      <div className="contents">
        <dt>Cards</dt>
        <dd className="text-right tabular-nums">{summary.cards}</dd>
      </div>
      <div className="contents">
        <dt>New</dt>
        <dd className="text-right tabular-nums">{summary.newCards}</dd>
      </div>
      <div className="contents">
        <dt>Ratings</dt>
        <dd className="text-right tabular-nums">{summary.reviews}</dd>
      </div>
      {GRADES.map(({ grade, label }) => (
        <div key={grade} className="contents">
          <dt className="pl-3 text-neutral-600 dark:text-neutral-400">{label}</dt>
          <dd className="text-right tabular-nums">{summary.byGrade[grade]}</dd>
        </div>
      ))}
      <div className="contents">
        <dt>Time</dt>
        <dd className="text-right tabular-nums">{formatDuration(summary.totalMs)}</dd>
      </div>
    </dl>
  );
}
