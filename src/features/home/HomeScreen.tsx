import { useEffect, useId, useRef, useState } from 'react';
import type { Clock } from '../../domain/clock.ts';
import type { Deck } from '../../domain/deck.ts';
import type { Repositories, ReviewOverview } from '../../db/repositories/index.ts';
import { BackupShortcut } from '../backup/BackupShortcut.tsx';
import { reviewLimitMessage } from '../../ui/reviewLimit.ts';

export type HomeTarget =
  'review' | 'practice' | 'exercises' | 'import' | 'backup' | 'sync' | 'settings';

interface Props {
  readonly repos: Pick<Repositories, 'review' | 'backup' | 'decks' | 'topic'>;
  readonly clock: Clock;
  readonly timeZone: string;
  readonly onNavigate: (target: HomeTarget) => void;
  /** Shows the Sync button (cloud sync is configured in this build). */
  readonly syncEnabled?: boolean;
  /** Automatic sync status shown in the Sync button (e.g. "Synced 17:05"); empty for none. */
  readonly syncStatus?: string;
  /** The status needs the user (amber, like an overdue backup). */
  readonly syncAttention?: boolean;
}

function dueText({ queue }: ReviewOverview): string {
  const n = queue.cards.length;
  if (n > 0) return n === 1 ? '1 card due' : `${String(n)} cards due`;
  return queue.waitUntil === undefined ? 'Nothing due right now' : 'Learning cards due later today';
}

const plural = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** SPEC §5 "Statistics": cards (per word and kind) and ratings of the study day, all decks. */
function reviewedText({ reviewedToday }: ReviewOverview): string {
  return `Reviewed today: ${plural(reviewedToday.cards, 'card')} · ${plural(reviewedToday.ratings, 'rating')} (all decks)`;
}

/** What the home screen reads on every refresh. */
interface HomeData {
  readonly overview: ReviewOverview;
  readonly decks: readonly Deck[];
}

/**
 * Start screen: the topic (one deck or all), what is due, the ways into review, practice, import,
 * backup and settings. The due counts
 * are recomputed every time the screen is shown (it remounts on navigation) and when the app comes
 * back to the foreground (an installed PWA can stay open across the day cutoff).
 */
export function HomeScreen({
  repos,
  clock,
  timeZone,
  onNavigate,
  syncEnabled = false,
  syncStatus = '',
  syncAttention = false,
}: Props) {
  const topicId = useId();
  const [data, setData] = useState<HomeData>();
  const [failed, setFailed] = useState(false);
  const [topicError, setTopicError] = useState(false);
  /**
   * The topic just picked, shown until a refresh brings the saved one (the select must not snap
   * back to the old value while saving). Cleared by the first refresh after the save finished.
   */
  const [chosenTopic, setChosenTopic] = useState<string>();
  const savingTopicRef = useRef(false);
  /** Bumped by "Try again" and by a topic change to run the effect again. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      Promise.all([repos.review.peek(timeZone), repos.decks.list()]).then(
        ([overview, decks]) => {
          if (!active) return;
          setData({ overview, decks });
          setFailed(false);
          if (!savingTopicRef.current) setChosenTopic(undefined);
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

  const overview = data?.overview;
  const counts = overview?.queue.counts;

  async function changeTopic(deckId: string) {
    setTopicError(false);
    setChosenTopic(deckId);
    savingTopicRef.current = true;
    try {
      // A deck deleted meanwhile is refused (not-found); the refresh below then shows "All decks".
      const result = await repos.topic.set(deckId === '' ? undefined : deckId);
      if (!result.ok && result.error.kind !== 'not-found') setTopicError(true);
    } catch {
      setTopicError(true);
    }
    savingTopicRef.current = false;
    setAttempt((n) => n + 1);
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      <header className="pt-6 text-center">
        <h1 className="text-3xl font-bold">Hanzi SRS</h1>
        <p className="text-lg text-neutral-600 dark:text-neutral-300">汉字 · spaced repetition</p>
      </header>

      {data && data.decks.length > 0 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={topicId} className="font-medium">
            Topic
          </label>
          {/* text-base (16 px): iOS Safari zooms into smaller form controls on focus. */}
          <select
            id={topicId}
            value={chosenTopic ?? data.overview.topic?.id ?? ''}
            onChange={(e) => void changeTopic(e.target.value)}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 bg-transparent px-3 text-base"
          >
            <option value="">All decks</option>
            {data.decks.map((deck) => (
              <option key={deck.id} value={deck.id}>
                {deck.name}
              </option>
            ))}
          </select>
          {topicError && (
            <p role="alert" className="text-red-700 dark:text-red-400">
              The topic could not be saved on this device. Try again.
            </p>
          )}
        </div>
      )}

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
              <p className="text-sm text-neutral-600 dark:text-neutral-300">
                {reviewedText(overview)}
              </p>
              {overview.queue.reviewLimitReached !== undefined && (
                <p className="font-medium">
                  {reviewLimitMessage(overview.queue.reviewLimitReached)}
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
            onNavigate('practice');
          }}
          className="min-h-14 touch-manipulation rounded-xl border-2 border-red-700 px-4 text-lg font-semibold text-red-700 dark:text-red-400"
        >
          Free practice
        </button>
        <button
          type="button"
          onClick={() => {
            onNavigate('exercises');
          }}
          className="min-h-14 touch-manipulation rounded-xl border-2 border-red-700 px-4 text-lg font-semibold text-red-700 dark:text-red-400"
        >
          Exam exercises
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
        <BackupShortcut
          backup={repos.backup}
          clock={clock}
          onOpen={() => {
            onNavigate('backup');
          }}
        />
        {syncEnabled && (
          <button
            type="button"
            onClick={() => {
              onNavigate('sync');
            }}
            className={`flex min-h-11 touch-manipulation items-center justify-between gap-2 rounded-lg border px-3 py-1 text-left ${
              syncAttention
                ? 'border-2 border-amber-600 text-amber-800 dark:text-amber-300'
                : 'border-neutral-500'
            }`}
          >
            <span className="font-medium">Sync</span>
            {/* Screen readers read the whole button as one name: "Sync, Synced 17:05". */}
            <span aria-live="polite" className="text-sm">
              {syncStatus !== '' && <span className="sr-only">, </span>}
              {syncAttention && <span aria-hidden="true">⚠ </span>}
              {syncStatus}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onNavigate('settings');
          }}
          className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
        >
          Settings
        </button>
      </div>
    </div>
  );
}
