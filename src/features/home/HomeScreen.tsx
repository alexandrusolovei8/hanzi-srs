import { useEffect, useState } from 'react';
import type { Clock } from '../../domain/clock.ts';
import type { Repositories, ReviewOverview } from '../../db/repositories/index.ts';
import { BackupPanel, type ShareFile } from '../backup/BackupPanel.tsx';

export type HomeTarget = 'review' | 'import' | 'restore';

interface Props {
  readonly repos: Pick<Repositories, 'review' | 'backup'>;
  readonly clock: Clock;
  readonly timeZone: string;
  readonly onNavigate: (target: HomeTarget) => void;
  readonly share?: ShareFile | undefined;
}

function dueText({ queue }: ReviewOverview): string {
  const n = queue.cards.length;
  if (n > 0) return n === 1 ? '1 card due' : `${String(n)} cards due`;
  return queue.waitUntil === undefined ? 'Nothing due right now' : 'Learning cards due later today';
}

/**
 * Start screen: what is due, the way into review and import, and the backup panel. The due counts
 * are recomputed every time the screen is shown (it remounts on navigation) and when the app comes
 * back to the foreground (an installed PWA can stay open across the day cutoff).
 */
export function HomeScreen({ repos, clock, timeZone, onNavigate, share }: Props) {
  const [overview, setOverview] = useState<ReviewOverview>();
  const [failed, setFailed] = useState(false);
  /** Bumped by "Try again" to run the effect again. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      repos.review.peek(timeZone).then(
        (next) => {
          if (!active) return;
          setOverview(next);
          setFailed(false);
        },
        () => {
          if (active) setFailed(true);
        },
      );
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [repos, timeZone, attempt]);

  const counts = overview?.queue.counts;

  return (
    <div className="flex flex-1 flex-col gap-6">
      <header className="pt-6 text-center">
        <h1 className="text-3xl font-bold">Hanzi SRS</h1>
        <p className="text-lg text-neutral-600 dark:text-neutral-300">汉字 · spaced repetition</p>
      </header>

      <section aria-labelledby="due-title" className="flex flex-col gap-3 text-center">
        <h2 id="due-title" className="sr-only">
          Today
        </h2>
        <div role="status" aria-live="polite">
          {failed ? (
            <div role="alert" className="flex flex-col gap-2">
              <p>Your cards could not be read from this device.</p>
              <button
                type="button"
                onClick={() => {
                  setAttempt((n) => n + 1);
                }}
                className="min-h-11 touch-manipulation self-center rounded-lg border border-neutral-500 px-4 font-medium"
              >
                Try again
              </button>
            </div>
          ) : overview ? (
            <>
              <p className="text-2xl font-semibold">{dueText(overview)}</p>
              {counts && overview.queue.cards.length > 0 && (
                <p className="text-neutral-600 dark:text-neutral-300">
                  {counts.new} new · {counts.learning} learning · {counts.review} to review
                </p>
              )}
            </>
          ) : (
            <p>Loading…</p>
          )}
        </div>
      </section>

      <div className="mt-auto flex flex-col gap-3">
        <button
          type="button"
          onClick={() => {
            onNavigate('review');
          }}
          className="min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 text-lg font-semibold text-white"
        >
          {overview?.sessionInProgress ? 'Continue review' : 'Start review'}
        </button>
        <button
          type="button"
          onClick={() => {
            onNavigate('import');
          }}
          className="min-h-14 touch-manipulation rounded-xl border-2 border-red-700 px-4 text-lg font-semibold text-red-700 dark:text-red-400"
        >
          Import words
        </button>
        <BackupPanel
          backup={repos.backup}
          clock={clock}
          timeZone={timeZone}
          onRestore={() => {
            onNavigate('restore');
          }}
          share={share}
        />
      </div>
    </div>
  );
}
