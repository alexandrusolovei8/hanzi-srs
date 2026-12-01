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
import {
  DEFAULT_SCHEDULER_SETTINGS,
  type Scheduler,
  type SchedulerFactory,
} from '../../domain/scheduler.ts';
import type { SessionSummary } from '../../domain/session.ts';
import type { RepoError, Repositories, ReviewState } from '../../db/repositories/index.ts';
import { BIG_BUTTON, GRADE_LABEL, GRADES } from '../../ui/grades.ts';
import { reviewLimitMessage } from '../../ui/reviewLimit.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { answerAnnouncement } from '../writing/announce.ts';
import { StudyCard } from '../writing/StudyCard.tsx';
import type { SaveBarrier } from './saveBarrier.ts';
import { TAP_GUARD_MS } from './timing.ts';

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
  /**
   * Tracks the pending-rating save so data operations can wait for it (SPEC §5 "Review session").
   * TODO(M4b): not used yet.
   */
  readonly saveBarrier?: SaveBarrier | undefined;
  /** Undo window, shortened by tests. TODO(M4b): not used yet. */
  readonly undoWindowMs?: number | undefined;
  /** Buttons stay disabled this long after a new card appears (double-tap guard). */
  readonly tapGuardMs?: number | undefined;
}

const LOAD_FAILED = 'The cards could not be loaded from this device.';
const SAVED_BUT_NOT_LOADED = 'Your rating was saved, but the next card could not be loaded.';

function describeRateError(error: RepoError): string {
  switch (error.kind) {
    case 'not-found':
      return 'This card no longer exists. Showing the next one.';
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

/**
 * One card at a time: hanzi → "Show answer" → pinyin + meaning → Again/Hard/Good/Easy.
 * Every rating is saved before the next card appears; the session lives in the database, so
 * leaving or closing the app resumes it.
 */
export default function ReviewScreen({
  review,
  clock,
  timeZone,
  onHome,
  schedulerFactory = defaultSchedulerFactory,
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

  // Time with the page hidden (phone locked, another app) does not count as answer time.
  useEffect(() => {
    const onVisibility = () => {
      timerRef.current =
        document.visibilityState === 'hidden'
          ? pauseAnswerTimer(timerRef.current, clock.now())
          : resumeAnswerTimer(timerRef.current, clock.now());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [clock]);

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

  const reload = useCallback(async () => {
    const next = await review.load(timeZone);
    show(next);
    return next;
  }, [review, timeZone, show]);

  useEffect(() => {
    let active = true;
    review.load(timeZone).then(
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
  }, [review, timeZone, show]);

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

  async function handleRate(grade: Grade) {
    const current = state?.current;
    if (!current || !scheduler || savingRef.current || guarded) return;
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      let result;
      try {
        result = await review.rate(
          scheduler,
          current.card.id,
          grade,
          answerElapsed(timerRef.current, clock.now()),
        );
      } catch {
        setError('The rating could not be saved on this device. Try again.');
        return;
      }
      if (!result.ok) {
        setError(describeRateError(result.error));
        if (result.error.kind === 'not-found') await reloadOrReport(LOAD_FAILED);
        return;
      }
      // Saved: the card must not stay on screen, or a retry would rate it twice.
      setState(undefined);
      const next = await reloadOrReport(SAVED_BUT_NOT_LOADED);
      if (next) {
        setAnnouncement(
          next.current
            ? `Saved ${GRADE_LABEL[grade]}. ${remainingText(next)}`
            : `Saved ${GRADE_LABEL[grade]}.`,
        );
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function handleReveal({ current }: ReviewState) {
    if (!current || guarded) return;
    setRevealed(true);
    setAnnouncement(answerAnnouncement(current));
  }

  /** Reloads the queue; on failure shows `message` with a retry instead of a card. */
  async function reloadOrReport(message: string): Promise<ReviewState | undefined> {
    setLoadError(undefined);
    try {
      return await reload();
    } catch {
      setLoadError(message);
      return undefined;
    }
  }

  async function handleDone() {
    setError(undefined);
    try {
      await review.finishSession();
    } catch {
      setError('The session could not be closed. Try again.');
      return;
    }
    onHome();
  }

  /** Back from the "Session complete" summary ends the session like "Done"; otherwise it resumes. */
  function handleBack() {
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
        <p role="alert" className="rounded-lg border-2 border-red-700 p-3">
          {error}
        </p>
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
          onHome={onHome}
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
