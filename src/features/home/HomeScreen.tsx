import { useEffect, useRef, useState } from 'react';
import type { Clock } from '../../domain/clock.ts';
import type { Deck } from '../../domain/deck.ts';
import type { Repositories, ReviewOverview } from '../../db/repositories/index.ts';
import { BackupShortcut } from '../backup/BackupShortcut.tsx';
import { DemoDeckButton } from '../demo/DemoDeckButton.tsx';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { menuStatus, MENU_ROW, MENU_ROW_ATTENTION } from '../../ui/menu.ts';
import { reviewLimitMessage } from '../../ui/reviewLimit.ts';
import { topicLabel } from '../../ui/topic.ts';

export type HomeTarget =
  | 'review'
  | 'practice'
  | 'exercises'
  | 'words'
  | 'stats'
  | 'import'
  | 'backup'
  | 'sync'
  | 'settings';

interface Props {
  readonly repos: Pick<Repositories, 'review' | 'backup' | 'decks' | 'topic' | 'words' | 'imports'>;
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
  /** False on a fresh install: home welcomes the user instead of saying nothing is due. */
  readonly hasWords: boolean;
}

/** The study screens, as a grid of tiles above the data rows (keeps the menu short on a phone). */
const TILES: readonly { target: HomeTarget; label: string; zh: string }[] = [
  { target: 'practice', label: 'Free practice', zh: '练习' },
  { target: 'exercises', label: 'Exam exercises', zh: '考试' },
  { target: 'words', label: 'Words & decks', zh: '生词' },
  { target: 'stats', label: 'Statistics', zh: '统计' },
];

/**
 * Start screen: the topic (any decks, or all), what is due, the ways into review, practice, import,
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
  const [data, setData] = useState<HomeData>();
  const [failed, setFailed] = useState(false);
  const [topicError, setTopicError] = useState(false);
  /**
   * The deck ids just picked (empty for "All decks"), shown until a refresh brings the saved topic
   * (the checkboxes must not snap back while saving). Cleared by the first refresh after every
   * pending save finished; a counter, since quick taps can overlap.
   */
  const [chosenTopic, setChosenTopic] = useState<readonly string[]>();
  const savingTopicRef = useRef(0);
  /** Bumped by "Try again" and by a topic change to run the effect again. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      Promise.all([repos.review.peek(timeZone), repos.decks.list(), repos.words.hasAny()]).then(
        ([overview, decks, hasWords]) => {
          if (!active) return;
          setData({ overview, decks, hasWords });
          setFailed(false);
          if (savingTopicRef.current === 0) setChosenTopic(undefined);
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
  const welcome = !failed && data !== undefined && !data.hasWords;

  /** The deck ids shown as selected: the pending choice, else the saved topic. */
  const selected: readonly string[] = chosenTopic ?? overview?.topic.map((d) => d.id) ?? [];

  async function changeTopic(deckIds: readonly string[]) {
    // Every deck ticked one by one is "All decks", so decks imported later are included too.
    const all = data !== undefined && data.decks.every((d) => deckIds.includes(d.id));
    const next = all ? [] : deckIds;
    setTopicError(false);
    setChosenTopic(next);
    savingTopicRef.current += 1;
    try {
      // A deck deleted meanwhile is refused (not-found); the refresh below then shows the saved topic.
      const result = await repos.topic.set(next);
      if (!result.ok && result.error.kind !== 'not-found') setTopicError(true);
    } catch {
      setTopicError(true);
    }
    savingTopicRef.current -= 1;
    setAttempt((n) => n + 1);
  }

  function toggleDeck(deckId: string) {
    void changeTopic(
      selected.includes(deckId) ? selected.filter((id) => id !== deckId) : [...selected, deckId],
    );
  }

  const menuItem = (target: HomeTarget, label: string) => (
    <li>
      <button
        type="button"
        onClick={() => {
          onNavigate(target);
        }}
        className={MENU_ROW}
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-2xl font-normal text-grid-strong">
          ›
        </span>
      </button>
    </li>
  );

  return (
    <div className="flex flex-1 flex-col gap-6">
      <header className="flex items-center gap-4 pt-4">
        {/* The app's mark: 汉字 written in two 田字格 cells, as on the first page of a copybook. */}
        <div aria-hidden="true" className="flex shrink-0">
          {['汉', '字'].map((c, i) => (
            <span
              key={c}
              lang="zh-Hans"
              className={`tianzige relative grid size-14 place-items-center bg-paper-raised text-4xl leading-none ${i === 0 ? 'text-pen' : '-ml-[1.5px]'}`}
            >
              {c}
            </span>
          ))}
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Hanzi SRS</h1>
          <p className="text-sm text-ink-soft">Spaced repetition and writing practice</p>
        </div>
      </header>

      {data && data.decks.length > 0 && (
        <details className="group rounded-lg border border-grid-strong bg-paper-raised">
          <summary className="flex min-h-11 cursor-pointer touch-manipulation list-none items-center gap-3 px-3 [&::-webkit-details-marker]:hidden">
            <span className="font-semibold">Topic</span>
            <span className="min-w-0 flex-1 truncate">
              {topicLabel(data.decks.filter((d) => selected.includes(d.id)))}
            </span>
            <span aria-hidden="true" className="text-grid-strong group-open:rotate-90">
              ›
            </span>
          </summary>
          <fieldset className="border-t border-grid px-3 pb-2">
            <legend className="sr-only">Decks to study</legend>
            {/* text-base (16 px) rows ≥ 44 px: comfortable taps on iPhone. */}
            <label className="flex min-h-11 touch-manipulation items-center gap-3 text-base">
              <input
                type="checkbox"
                checked={selected.length === 0}
                onChange={() => void changeTopic([])}
                className="size-5 accent-pen"
              />
              All decks
            </label>
            {data.decks.map((deck) => (
              <label
                key={deck.id}
                className="flex min-h-11 touch-manipulation items-center gap-3 text-base"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(deck.id)}
                  onChange={() => {
                    toggleDeck(deck.id);
                  }}
                  className="size-5 accent-pen"
                />
                <span className="min-w-0 truncate">{deck.name}</span>
              </label>
            ))}
          </fieldset>
        </details>
      )}
      {topicError && (
        <p role="alert" className="-mt-4 text-pen">
          The topic could not be saved on this device. Try again.
        </p>
      )}

      {welcome && (
        <section
          aria-labelledby="welcome-title"
          className="flex flex-col gap-3 rounded-xl border-2 border-grid-strong bg-paper-raised p-4"
        >
          <h2 id="welcome-title" className="text-2xl font-bold tracking-tight">
            Welcome{' '}
            <span lang="zh-Hans" className="text-pen">
              欢迎
            </span>
          </h2>
          <p className="text-ink-soft">
            Learn to read and write Chinese words with spaced repetition. Start with 20 HSK 1 words,
            or bring your own list.
          </p>
          <DemoDeckButton
            repos={repos}
            onLoaded={() => {
              setAttempt((n) => n + 1);
            }}
            className={`${BIG_BUTTON} bg-primary`}
          />
          <button
            type="button"
            onClick={() => {
              onNavigate('import');
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-grid-strong font-semibold"
          >
            Import CSV
          </button>
        </section>
      )}

      {/* The welcome card replaces "Nothing due": there is nothing to count yet. */}
      <section aria-labelledby="due-title" hidden={welcome} className="flex flex-col gap-2">
        <h2 id="due-title" className="sr-only">
          Today
        </h2>
        <div role="status" aria-live="polite" className="flex flex-col gap-1">
          {failed ? (
            <div role="alert" className="flex flex-col items-start gap-2">
              <p>Your cards could not be read from this device.</p>
              <button
                type="button"
                onClick={() => {
                  setAttempt((n) => n + 1);
                }}
                className="min-h-11 touch-manipulation rounded-lg border border-grid-strong px-4 font-semibold"
              >
                Try again
              </button>
            </div>
          ) : overview && !welcome ? (
            <>
              <p className="text-3xl leading-tight font-bold tracking-tight">{dueText(overview)}</p>
              {counts && overview.queue.cards.length > 0 && (
                <p className="text-ink-soft">
                  {counts.new} new, {counts.learning} learning, {counts.review} to review
                </p>
              )}
              <p className="text-sm text-ink-soft">{reviewedText(overview)}</p>
              {overview.queue.reviewLimitReached !== undefined && (
                <p className="font-semibold text-ochre">
                  {reviewLimitMessage(overview.queue.reviewLimitReached)}
                </p>
              )}
            </>
          ) : overview ? null : (
            <p className="text-ink-soft">Loading…</p>
          )}
        </div>
      </section>

      <nav aria-label="Study and data" className="mt-auto flex flex-col gap-4">
        <ul className="grid grid-cols-2 gap-2">
          {TILES.map(({ target, label, zh }) => (
            <li key={target}>
              <button
                type="button"
                onClick={() => {
                  onNavigate(target);
                }}
                className="flex min-h-14 w-full touch-manipulation items-center gap-2 rounded-xl border border-grid-strong bg-paper-raised px-3 text-left leading-tight font-semibold"
              >
                <span aria-hidden="true" lang="zh-Hans" className="shrink-0 text-xl text-pen">
                  {zh}
                </span>
                {label}
              </button>
            </li>
          ))}
        </ul>
        <ul className="ruled border-y border-grid">
          {menuItem('import', 'Import words')}
          <li>
            <BackupShortcut
              backup={repos.backup}
              clock={clock}
              onOpen={() => {
                onNavigate('backup');
              }}
            />
          </li>
          {syncEnabled && (
            <li>
              <button
                type="button"
                onClick={() => {
                  onNavigate('sync');
                }}
                className={`${MENU_ROW} ${syncAttention ? MENU_ROW_ATTENTION : ''}`}
              >
                <span>Sync</span>
                {/* Screen readers read the whole button as one name: "Sync, Synced 17:05". */}
                <span aria-live="polite" className={menuStatus(syncAttention)}>
                  {syncStatus !== '' && <span className="sr-only">, </span>}
                  {syncAttention && <span aria-hidden="true">⚠ </span>}
                  {syncStatus}
                  {syncStatus === '' && (
                    <span aria-hidden="true" className="text-2xl text-grid-strong">
                      ›
                    </span>
                  )}
                </span>
              </button>
            </li>
          )}
          {menuItem('settings', 'Settings')}
        </ul>
        {!welcome && (
          <button
            type="button"
            onClick={() => {
              onNavigate('review');
            }}
            className={`${BIG_BUTTON} bg-primary`}
          >
            {overview?.sessionInProgress ? 'Continue review' : 'Start review'}
          </button>
        )}
      </nav>
    </div>
  );
}
