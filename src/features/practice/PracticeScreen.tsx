import { useCallback, useEffect, useId, useState } from 'react';
import type { Grade } from '../../domain/card.ts';
import {
  answerPractice,
  nextPracticeBatch,
  PRACTICE_BATCH_SIZE,
  startPractice,
  type PracticeSession,
  type Random,
} from '../../domain/practice.ts';
import type { PracticeDeck, Repositories, ReviewItem } from '../../db/repositories/index.ts';
import { systemRandom } from '../../platform/system.ts';
import { BIG_BUTTON, GRADE_LABEL, GRADES } from '../../ui/grades.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';

export interface PracticeScreenProps {
  readonly practice: Repositories['practice'];
  readonly onHome: () => void;
  /** Injectable for tests; Math.random by default. */
  readonly random?: Random | undefined;
}

const LOAD_FAILED = 'The cards could not be loaded from this device.';

/** The batch in progress, or its summary once finished. */
type Phase =
  | { readonly kind: 'active'; readonly session: PracticeSession<ReviewItem> }
  | { readonly kind: 'summary'; readonly session: PracticeSession<ReviewItem> };

/**
 * Free practice: random batches of the topic's cards, outside the schedule. Ratings only move the
 * card within the batch ("Again" brings it back at the end); nothing is saved — no FSRS update, no
 * ReviewLog, no daily limit. "Finish" is always available, so an all-"Again" batch cannot trap you.
 */
export default function PracticeScreen({
  practice,
  onHome,
  random = systemRandom,
}: PracticeScreenProps) {
  const id = useId();
  const [deck, setDeck] = useState<PracticeDeck>();
  const [loadError, setLoadError] = useState(false);
  /** Bumped by "Try again" to load again. */
  const [attempt, setAttempt] = useState(0);
  /** What is left of the shuffled deck for the next batches. */
  const [pool, setPool] = useState<readonly ReviewItem[]>([]);
  const [phase, setPhase] = useState<Phase>();
  const [revealed, setRevealed] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const startBatch = useCallback(
    (items: readonly ReviewItem[], currentPool: readonly ReviewItem[]) => {
      const next = nextPracticeBatch(currentPool, items, random);
      setPool(next.pool);
      setPhase({ kind: 'active', session: startPractice(next.batch) });
      setRevealed(false);
    },
    [random],
  );

  useEffect(() => {
    let active = true;
    practice.load().then(
      (loaded) => {
        if (!active) return;
        setDeck(loaded);
        setLoadError(false);
        startBatch(loaded.items, []);
      },
      () => {
        if (active) setLoadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [practice, attempt, startBatch]);

  const current = phase?.kind === 'active' ? phase.session.queue[0] : undefined;

  function handleReveal(item: ReviewItem) {
    setRevealed(true);
    const { pinyin, meaning } = item.word;
    setAnnouncement(`Answer: ${[pinyin, meaning || 'no meaning yet'].filter(Boolean).join(', ')}`);
  }

  function handleAnswer(item: ReviewItem, grade: Grade) {
    if (phase?.kind !== 'active' || phase.session.queue[0] !== item) return; // double tap
    const session = answerPractice(phase.session, grade);
    setRevealed(false);
    if (session.queue.length === 0) {
      setPhase({ kind: 'summary', session });
      setAnnouncement(`${GRADE_LABEL[grade]}. Batch complete.`);
    } else {
      setPhase({ kind: 'active', session });
      const n = session.queue.length;
      setAnnouncement(`${GRADE_LABEL[grade]}. ${n === 1 ? '1 card' : `${String(n)} cards`} left.`);
    }
  }

  function handleFinish() {
    if (phase?.kind !== 'active') return;
    if (phase.session.answers === 0) {
      onHome();
      return;
    }
    setPhase({ kind: 'summary', session: phase.session });
    setAnnouncement('Practice finished.');
  }

  const titleId = `${id}-title`;
  const left = phase?.kind === 'active' ? phase.session.queue.length : 0;

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Practice" titleId={titleId} onBack={onHome}>
        {current && (
          <>
            <p className="text-sm font-semibold tabular-nums" aria-label={`${String(left)} left`}>
              {left}
            </p>
            <button
              type="button"
              onClick={handleFinish}
              className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-3 font-medium"
            >
              Finish
            </button>
          </>
        )}
      </ScreenHeader>

      {deck?.topic && (
        <p className="-mt-2 truncate text-sm text-neutral-600 dark:text-neutral-400">
          Topic: {deck.topic.name}
        </p>
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border-2 border-red-700 p-3">
          <p>{LOAD_FAILED}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Try again
          </button>
        </div>
      )}

      {!deck && !loadError && <p role="status">Loading cards…</p>}

      {deck && deck.items.length === 0 && (
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex flex-1 flex-col justify-center gap-3 text-center">
            <h2 className="text-2xl font-bold">Nothing to practise</h2>
            <p>This topic has no words yet. Import some words first.</p>
          </div>
          <button type="button" onClick={onHome} className={`${BIG_BUTTON} bg-red-700`}>
            Home
          </button>
        </div>
      )}

      {current && (
        <>
          <p className="text-center text-sm text-neutral-600 dark:text-neutral-400">
            Practice does not change your review schedule.
          </p>
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <p lang="zh-Hans" className="text-7xl leading-tight font-medium break-all">
              {current.word.hanzi}
            </p>
            {revealed && (
              <div className="flex flex-col gap-2">
                {current.word.pinyin && (
                  <p lang="zh-Latn-pinyin" className="text-2xl">
                    {current.word.pinyin}
                  </p>
                )}
                {current.word.meaning ? (
                  <p className="text-xl">{current.word.meaning}</p>
                ) : (
                  <p className="text-xl text-neutral-600 italic dark:text-neutral-400">
                    No meaning yet
                  </p>
                )}
              </div>
            )}
          </div>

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
                    onClick={() => {
                      handleAnswer(current, grade);
                    }}
                    className={`${BIG_BUTTON} ${className}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  handleReveal(current);
                }}
                className={`${BIG_BUTTON} bg-neutral-800 dark:bg-neutral-200 dark:text-neutral-900`}
              >
                Show answer
              </button>
            )}
          </div>
        </>
      )}

      {deck && phase?.kind === 'summary' && (
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex flex-1 flex-col justify-center gap-3 text-center">
            <h2 className="text-2xl font-bold">Practice finished</h2>
            <PracticeSummary session={phase.session} />
            <p className="text-neutral-600 dark:text-neutral-400">Nothing was saved.</p>
          </div>
          <button
            type="button"
            onClick={() => {
              startBatch(deck.items, pool);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Practice{' '}
            {Math.min(PRACTICE_BATCH_SIZE, pool.length > 0 ? pool.length : deck.items.length)} more
          </button>
          <button
            type="button"
            onClick={onHome}
            className="min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium"
          >
            Done
          </button>
        </div>
      )}
    </section>
  );
}

function PracticeSummary({ session }: { readonly session: PracticeSession<ReviewItem> }) {
  return (
    <dl
      className="mx-auto grid grid-cols-2 gap-x-6 gap-y-1 text-left"
      aria-label="Practice summary"
    >
      <dt>Answers</dt>
      <dd className="text-right tabular-nums">{session.answers}</dd>
      {GRADES.map(({ grade, label }) => (
        <div key={grade} className="contents">
          <dt className="pl-3 text-neutral-600 dark:text-neutral-400">{label}</dt>
          <dd className="text-right tabular-nums">{session.byGrade[grade]}</dd>
        </div>
      ))}
    </dl>
  );
}
