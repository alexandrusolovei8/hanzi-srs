import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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
import { formatInterval } from '../../domain/interval.ts';
import type { PendingRating } from '../../domain/pending.ts';
import {
  DEFAULT_SCHEDULER_SETTINGS,
  previewIntervals,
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
import { topicLabel } from '../../ui/topic.ts';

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

/** How a save of the pending rating ended (see commitPending). */
type CommitResult = 'saved' | 'stale' | 'failed';

/** A rating in its undo window (SPEC §5 "Review session"), and where its save stands. */
interface Pending {
  readonly rating: PendingRating;
  readonly grade: Grade;
  /** waiting: undoable; saving: the save runs (no Undo); failed: kept, shown with "Try again". */
  readonly status: 'waiting' | 'saving' | 'failed';
  /** Ends the rating in the save barrier (tracked since it was created). Called once. */
  readonly settle: (outcome: SaveOutcome) => void;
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
  /** When the answer was shown (undefined while hidden); the interval previews count from it. */
  const [revealedAt, setRevealedAt] = useState<number>();
  const revealed = revealedAt !== undefined;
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
  /** "Discard rating" was tapped: ask before dropping a rating whose save keeps failing. */
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const confirmingRef = useRef(false);
  useEffect(() => {
    // The question takes the focus on its safe answer; "Keep rating" gives it back to the button.
    if (confirmDiscard) keepRef.current?.focus();
    else if (confirmingRef.current) discardRef.current?.focus();
    confirmingRef.current = confirmDiscard;
  }, [confirmDiscard]);

  /** What is on screen, for actions that run after an await (state in their closure is old). */
  const stateRef = useRef<ReviewState | undefined>(undefined);
  /** False once unmounted. */
  const mountedRef = useRef(true);
  /** True once onHome was called: the screen is closing, whatever is queued must not run. */
  const leftRef = useRef(false);
  /** The screen is open: actions may update it, read the database and reload the queue. */
  const alive = useCallback(() => mountedRef.current && !leftRef.current, []);

  /**
   * Every action (rate, undo, back, done, retry, reload, the timed save) runs here, one after
   * another: each one starts when the previous one has finished, so they never interleave between
   * their awaits. An action queued after the screen closed does not run.
   */
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback(
    (action: () => Promise<unknown>) => {
      const next = queueRef.current
        .then(async () => {
          if (alive()) await action();
        })
        .catch(() => undefined);
      queueRef.current = next;
      return next;
    },
    [alive],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** The pending rating: a ref for the actions (always current), state to render it. */
  const pendingRef = useRef<Pending | undefined>(undefined);
  const [pending, setPendingState] = useState<Pending>();
  const setPending = useCallback((next: Pending | undefined) => {
    pendingRef.current = next;
    if (mountedRef.current) setPendingState(next);
  }, []);
  /** The save in flight, so every trigger (timeout, Back, pagehide…) shares one save. */
  const commitRef = useRef<Promise<CommitResult> | undefined>(undefined);
  /** Undo countdown: deadline while running, time left while paused (Undo has the focus). */
  const countdownRef = useRef<{
    timer?: ReturnType<typeof setTimeout> | undefined;
    deadline: number;
    left: number;
  }>({ deadline: 0, left: 0 });

  const setShown = useCallback((next: ReviewState | undefined) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const show = useCallback(
    (next: ReviewState) => {
      setShown(next);
      setRevealedAt(undefined);
      timerRef.current = startAnswerTimer(clock.now());
      if (document.visibilityState === 'hidden') {
        timerRef.current = pauseAnswerTimer(timerRef.current, clock.now());
      }
      setGuarded(tapGuardMs > 0);
      setShownCount((n) => n + 1);
    },
    [clock, tapGuardMs, setShown],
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

  /**
   * Reloads the queue (seeing the pending rating, if any, as saved) and shows it; on failure shows
   * `message` with a retry instead of a card. Never runs once the screen is closed: review.load
   * writes (it starts or resumes the session and clears a stale topic).
   */
  const refresh = useCallback(
    async (
      message: string = LOAD_FAILED,
      options: Omit<ReviewReadOptions, 'pending'> = {},
    ): Promise<ReviewState | undefined> => {
      if (!alive()) return undefined;
      setLoadError(undefined);
      try {
        const next = await review.load(timeZone, undefined, {
          ...options,
          pending: pendingRef.current?.rating,
        });
        if (!alive()) return undefined;
        show(next);
        return next;
      } catch {
        if (alive()) setLoadError(message);
        return undefined;
      }
    },
    [alive, review, timeZone, show],
  );

  useEffect(() => {
    void enqueue(() => refresh());
  }, [enqueue, refresh]);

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
        void enqueue(() => refresh());
      },
      Math.max(0, waitUntil - clock.now()) + 1000,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [waitUntil, clock, enqueue, refresh]);

  function stopCountdown() {
    clearTimeout(countdownRef.current.timer);
    countdownRef.current.timer = undefined;
  }

  /**
   * Saves the pending rating, if any: 'saved' when nothing is left pending, 'stale' when it was
   * dropped because the card changed elsewhere, 'failed' when the save failed (the rating is kept
   * pending, with "Try again"). Concurrent calls share one save. It only saves: what to show next
   * (a reload after 'stale') is up to the caller, which knows whether the screen is still open.
   */
  const commitPending = useCallback((): Promise<CommitResult> => {
    const current = pendingRef.current;
    if (current === undefined) return Promise.resolve('saved');
    if (commitRef.current) return commitRef.current;
    clearTimeout(countdownRef.current.timer);
    countdownRef.current.timer = undefined;
    setPending({ ...current, status: 'saving' });
    const run = async (): Promise<CommitResult> => {
      let result;
      try {
        result = await review.commit(current.rating);
      } catch {
        result = undefined;
      }
      if (result?.ok) {
        current.settle('saved');
        setPending(undefined);
        return 'saved';
      }
      if (result && (result.error.kind === 'stale' || result.error.kind === 'not-found')) {
        // The card changed in the database: the rating is dropped (not saved).
        current.settle('failed');
        setPending(undefined);
        if (mountedRef.current) setError(STALE);
        return 'stale';
      }
      setPending({ ...current, status: 'failed' });
      if (mountedRef.current) setError(SAVE_FAILED);
      // With the screen gone nobody can retry: the rating ends here, not saved.
      else current.settle('failed');
      return 'failed';
    };
    const promise = run().finally(() => {
      commitRef.current = undefined;
    });
    commitRef.current = promise;
    return promise;
  }, [review, setPending]);

  /** Saves the pending rating; after 'stale', shows the queue as it now is. */
  const saveAndRefresh = useCallback(async () => {
    if ((await commitPending()) === 'stale') await refresh();
  }, [commitPending, refresh]);

  function startCountdown(ms: number) {
    stopCountdown();
    countdownRef.current.deadline = clock.now() + ms;
    countdownRef.current.left = ms;
    countdownRef.current.timer = setTimeout(() => {
      countdownRef.current.timer = undefined;
      void enqueue(saveAndRefresh);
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

  /**
   * Saves the pending rating now, outside the queue: the page is going away and iOS may end the app
   * soon after. Only what follows the save (a reload after 'stale') waits in the queue.
   */
  const saveNow = useCallback(() => {
    void commitPending().then((result) => {
      if (result === 'stale') void enqueue(() => refresh());
    });
  }, [commitPending, enqueue, refresh]);

  /** The page is hidden or being unloaded: a rating created meanwhile is saved at once. */
  const hiddenRef = useRef(false);

  // Save the pending rating when the page is hidden or unloaded.
  useEffect(() => {
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      hiddenRef.current = hidden;
      timerRef.current = hidden
        ? pauseAnswerTimer(timerRef.current, clock.now())
        : resumeAnswerTimer(timerRef.current, clock.now());
      if (hidden) saveNow();
    };
    const onPageHide = () => {
      hiddenRef.current = true;
      saveNow();
    };
    const onPageShow = () => {
      hiddenRef.current = document.visibilityState === 'hidden';
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [clock, saveNow]);

  // Leaving the screen saves the pending rating (only the save: nothing is reloaded or shown).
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

  /** Called once the screen may close: nothing queued after it runs. */
  function leave() {
    leftRef.current = true;
    onHome();
  }

  function handleRate(grade: Grade) {
    const shown = state?.current;
    if (!shown || !scheduler || savingRef.current || guarded) return;
    savingRef.current = true;
    setSaving(true);
    void enqueue(async () => {
      try {
        await rate(scheduler, shown.card.id, grade);
      } finally {
        savingRef.current = false;
        if (mountedRef.current) setSaving(false);
      }
    });
  }

  async function rate(ratingScheduler: Scheduler, cardId: string, grade: Grade) {
    setError(undefined);
    // At most one rating is pending: the previous one is saved first.
    const committed = await commitPending();
    if (!alive() || committed === 'failed') return;
    if (committed === 'stale') {
      await refresh();
      return;
    }
    // Read after the await: the card tapped must still be the one on screen.
    const current = stateRef.current?.current;
    if (current?.card.id !== cardId) return;
    let result;
    try {
      result = await review.prepare(
        ratingScheduler,
        current.card,
        grade,
        answerElapsed(timerRef.current, clock.now()),
      );
    } catch {
      if (alive()) setError(describeRateError({ kind: 'write-failed', message: '' }));
      return;
    }
    if (!alive()) return;
    if (!result.ok) {
      setError(describeRateError(result.error));
      if (result.error.kind === 'not-found' || result.error.kind === 'stale') await refresh();
      return;
    }
    // Tracked from now on: a screen shown next waits until this rating is saved or discarded.
    let settle: (outcome: SaveOutcome) => void = () => undefined;
    saveBarrier?.track(
      new Promise<SaveOutcome>((resolve) => {
        settle = resolve;
      }),
    );
    setPending({ rating: result.value, grade, status: 'waiting', settle });
    // Hidden while the rating was prepared: no one can undo it, and the app may be ended soon.
    if (hiddenRef.current || document.visibilityState === 'hidden') saveNow();
    else startCountdown(undoWindowMs);
    // The rated card stays on screen, inert while `saving`, until the next one is read: blanking
    // it would flash "Loading cards…" between every two cards.
    const next = await refresh(NEXT_NOT_LOADED);
    // Only a failed load removes it: the queue already sees it as rated.
    if (!next && alive()) setShown(undefined);
    if (next) {
      setAnnouncement(
        next.current
          ? `Rated ${GRADE_LABEL[grade]} · Undo. ${remainingText(next)}`
          : `Rated ${GRADE_LABEL[grade]} · Undo.`,
      );
    }
  }

  /**
   * Not held by the double-tap guard: Undo is a button that appears with the next card, not one
   * that a second tap on a grade could land on, and a quick Undo is the point of the window.
   */
  function handleUndo() {
    if (pendingRef.current?.status !== 'waiting') return;
    stopCountdown();
    void enqueue(async () => {
      const current = pendingRef.current;
      // The save may have started meanwhile (page hidden): then it is too late to undo.
      if (current?.status !== 'waiting') return;
      stopCountdown();
      current.settle('discarded');
      setPending(undefined);
      setError(undefined);
      // Nothing was written: the card comes back with its answer hidden.
      const next = await refresh(LOAD_FAILED, { preferCardId: current.rating.card.id });
      if (next) setAnnouncement(`Rating undone. ${remainingText(next)}`);
    });
  }

  function retrySave() {
    setConfirmDiscard(false);
    void enqueue(async () => {
      setError(undefined);
      await saveAndRefresh();
    });
  }

  /** "Discard rating" (after the confirmation): a rating whose save keeps failing is dropped. */
  function handleDiscard() {
    setConfirmDiscard(false);
    void enqueue(async () => {
      const current = pendingRef.current;
      if (current?.status !== 'failed') return;
      current.settle('discarded');
      setPending(undefined);
      setError(undefined);
      // Nothing was written: the card is due again and comes back with its answer hidden.
      const next = await refresh(LOAD_FAILED, { preferCardId: current.rating.card.id });
      if (next) setAnnouncement(`Rating discarded. ${remainingText(next)}`);
    });
  }

  function retryLoad() {
    void enqueue(() => refresh());
  }

  function handleReveal({ current }: ReviewState) {
    if (!current || guarded) return;
    setRevealedAt(clock.now());
    setAnnouncement(answerAnnouncement(current));
  }

  async function finish() {
    try {
      await review.finishSession();
    } catch {
      if (alive()) setError('The session could not be closed. Try again.');
      return;
    }
    if (alive()) leave();
  }

  function handleDone() {
    void enqueue(async () => {
      setError(undefined);
      const committed = await commitPending();
      if (!alive() || committed === 'failed') return;
      if (committed === 'stale') {
        // The summary counted a rating that was not saved: show the queue as it is now.
        await refresh();
        return;
      }
      await finish();
    });
  }

  /** Back from the "Session complete" summary ends the session like "Done"; otherwise it resumes. */
  function handleBack() {
    void enqueue(async () => {
      // Back waits for the pending save and stays on the screen if it fails.
      const committed = await commitPending();
      if (!alive() || committed === 'failed') return;
      if (committed === 'stale') {
        await refresh();
        if (!alive()) return;
      }
      // Read after the awaits: the queue may have changed since the tap.
      const now = stateRef.current;
      const finished =
        now !== undefined &&
        !now.current &&
        now.queue.waitUntil === undefined &&
        now.summary.reviews > 0;
      if (finished) await finish();
      else leave();
    });
  }

  /** Desktop shortcuts: Space/Enter show the answer, 1–4 rate, Z undoes. */
  function handleKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key.toLowerCase() === 'z') {
      handleUndo();
      return;
    }
    if (!state?.current) return;
    if (event.key === ' ' || event.key === 'Enter') {
      // A focused button or link already acts on these keys by itself.
      if (revealed || target?.closest('button, a, summary')) return;
      event.preventDefault();
      handleReveal(state);
      return;
    }
    const chosen = GRADES[['1', '2', '3', '4'].indexOf(event.key)];
    if (chosen && revealed) {
      event.preventDefault();
      handleRate(chosen.grade);
    }
  }

  // One window listener for the screen's life, always calling the latest handler.
  const keyRef = useRef(handleKey);
  useEffect(() => {
    keyRef.current = handleKey;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      keyRef.current(event);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  /** What each rating would schedule, shown on its button. */
  const card = state?.current?.card;
  const intervals = useMemo(
    () =>
      scheduler && card && revealedAt !== undefined
        ? previewIntervals(scheduler, card, revealedAt)
        : {},
    [scheduler, card, revealedAt],
  );

  const titleId = `${id}-title`;
  const counts = state?.queue.counts;
  const undoable = pending?.status === 'waiting';
  const done = state?.summary.reviews ?? 0;
  const total = done + (state?.queue.cards.length ?? 0);

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Review" titleId={titleId} onBack={handleBack}>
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

      {total > 0 && (
        <div
          role="progressbar"
          aria-label="Session progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="-mt-4 h-1 overflow-hidden rounded-full bg-grid/40"
        >
          <div
            className="h-full bg-pen transition-[width] duration-300"
            style={{ width: `${String((done / total) * 100)}%` }}
          />
        </div>
      )}

      {state && state.topic.length > 0 && (
        <p className="-mt-2 truncate text-sm text-neutral-600 dark:text-neutral-400">
          Topic: {topicLabel(state.topic)}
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
          {pending?.status === 'failed' && !confirmDiscard && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={retrySave}
                className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
              >
                Try again
              </button>
              <button
                ref={discardRef}
                type="button"
                onClick={() => {
                  setConfirmDiscard(true);
                }}
                className="min-h-11 touch-manipulation rounded-lg border border-red-700 font-medium text-red-700 dark:text-red-400"
              >
                Discard rating
              </button>
            </div>
          )}
          {pending?.status === 'failed' && confirmDiscard && (
            <div role="group" aria-labelledby={`${id}-discard`} className="flex flex-col gap-2">
              <p id={`${id}-discard`} className="font-medium">
                Discard this rating? It will not be saved, and the card will be shown again.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  ref={keepRef}
                  type="button"
                  onClick={() => {
                    setConfirmDiscard(false);
                  }}
                  className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
                >
                  Keep rating
                </button>
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="min-h-11 touch-manipulation rounded-lg bg-red-700 font-medium text-white"
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border-2 border-red-700 p-3">
          <p>{loadError}</p>
          <button type="button" onClick={retryLoad} className={`${BIG_BUTTON} bg-red-700`}>
            Try again
          </button>
        </div>
      )}

      {!state && !loadError && <p role="status">Loading cards…</p>}

      {pending && pending.status !== 'failed' && (
        // A floating toast over the header: it comes and goes without moving the card. The notice
        // itself is announced by the status region above; it never takes the focus.
        <div
          data-testid="undo-toast"
          className="toast-in fixed top-[calc(env(safe-area-inset-top)+0.5rem)] left-1/2 z-10 flex min-h-12 -translate-x-1/2 items-center gap-2 rounded-full border border-grid-strong bg-paper-raised py-0.5 pr-1 pl-4 whitespace-nowrap shadow-lg"
        >
          <p className={undoable ? '' : 'pr-3'}>Rated {GRADE_LABEL[pending.grade]}</p>
          {undoable && (
            <button
              type="button"
              onClick={handleUndo}
              onFocus={pauseCountdown}
              onBlur={resumeCountdown}
              className="min-h-11 min-w-16 touch-manipulation rounded-full px-3 font-semibold text-pen"
            >
              Undo
            </button>
          )}
        </div>
      )}

      {state?.current && (
        <>
          {/* Keyed per presentation: a card that comes straight back ("Again") starts with a blank
              canvas and a closed stroke-order hint. */}
          <StudyCard
            key={`${state.current.card.id}:${String(state.current.card.reps)}`}
            item={state.current}
            revealed={revealed}
          />

          <div className="mt-auto">
            {revealed ? (
              <div
                role="group"
                aria-label="How well did you remember?"
                className="grid grid-cols-4 gap-2"
              >
                {GRADES.map(({ grade, label, className }, i) => {
                  const interval = intervals[grade];
                  const nextId = `${id}-next-${String(grade)}`;
                  return (
                    <button
                      key={grade}
                      type="button"
                      disabled={saving || !scheduler}
                      aria-disabled={guarded || undefined}
                      aria-keyshortcuts={String(i + 1)}
                      // Name "Good", description "4d": the interval is read after the grade.
                      aria-describedby={interval === undefined ? undefined : nextId}
                      onClick={() => {
                        handleRate(grade);
                      }}
                      // While saving (a few ms) the buttons do not dim: it would flash every card.
                      className={`${BIG_BUTTON} flex flex-col items-center justify-center py-1 leading-tight ${className} ${saving ? 'disabled:opacity-100!' : ''}`}
                    >
                      {label}
                      {interval !== undefined && (
                        <span
                          id={nextId}
                          aria-hidden="true"
                          className="text-sm font-medium tabular-nums"
                        >
                          {formatInterval(interval)}
                        </span>
                      )}
                    </button>
                  );
                })}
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
            <p aria-hidden="true" className="shortcut-hint mt-2 text-center text-xs text-ink-soft">
              Space to show the answer · 1–4 to rate · Z to undo
            </p>
          </div>
        </>
      )}

      {state && !state.current && (
        <EmptyQueue
          state={state}
          now={clock.now()}
          onRefresh={retryLoad}
          onHome={handleBack}
          onDone={handleDone}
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
