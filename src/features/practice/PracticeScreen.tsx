import { useCallback, useEffect, useId, useState } from 'react';
import type { CardKind, Grade } from '../../domain/card.ts';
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
import { answerAnnouncement } from '../writing/announce.ts';
import { StudyCard } from '../writing/StudyCard.tsx';
import { topicLabel } from '../../ui/topic.ts';

export interface PracticeScreenProps {
  readonly practice: Repositories['practice'];
  readonly onHome: () => void;
  /** Injectable for tests; Math.random by default. */
  readonly random?: Random | undefined;
}

const LOAD_FAILED = 'The cards could not be loaded from this device.';

/** The practisable cards of the topic, per mode. */
type Decks = Readonly<Record<CardKind, PracticeDeck>>;

/** Choosing a mode, a batch in progress, or its summary. */
type Phase =
  | { readonly kind: 'choose' }
  | {
      readonly kind: 'active' | 'summary';
      readonly mode: CardKind;
      readonly session: PracticeSession<ReviewItem>;
    };

const SECONDARY =
  'min-h-11 touch-manipulation rounded-lg border border-neutral-500 font-medium disabled:opacity-40';

/**
 * Free practice: pick a mode (Recognition or Writing, independent of each other: writing does not
 * wait for the word's recognition card to be reviewed), then random batches of the topic's cards,
 * outside the schedule. Ratings only move the card within the batch ("Again" brings it back at
 * the end); nothing is saved — no FSRS update, no ReviewLog, no daily limit. "Finish" is always
 * available, so an all-"Again" batch cannot trap you.
 */
export default function PracticeScreen({
  practice,
  onHome,
  random = systemRandom,
}: PracticeScreenProps) {
  const id = useId();
  const [decks, setDecks] = useState<Decks>();
  const [loadError, setLoadError] = useState(false);
  /** Bumped by "Try again" to load again. */
  const [attempt, setAttempt] = useState(0);
  /** What is left of the shuffled deck of the current mode for the next batches. */
  const [pool, setPool] = useState<readonly ReviewItem[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' });
  const [revealed, setRevealed] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([practice.load('recognition'), practice.load('production')]).then(
      ([recognition, production]) => {
        if (!active) return;
        setDecks({ recognition, production });
        setLoadError(false);
      },
      () => {
        if (active) setLoadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [practice, attempt]);

  const startBatch = useCallback(
    (mode: CardKind, items: readonly ReviewItem[], currentPool: readonly ReviewItem[]) => {
      const next = nextPracticeBatch(currentPool, items, random);
      setPool(next.pool);
      setPhase({ kind: 'active', mode, session: startPractice(next.batch) });
      setRevealed(false);
    },
    [random],
  );

  function chooseMode(mode: CardKind) {
    if (decks) startBatch(mode, decks[mode].items, []);
  }

  const current = phase.kind === 'active' ? phase.session.queue[0] : undefined;

  function handleReveal(item: ReviewItem) {
    setRevealed(true);
    setAnnouncement(answerAnnouncement(item));
  }

  function handleAnswer(item: ReviewItem, grade: Grade) {
    if (phase.kind !== 'active' || phase.session.queue[0] !== item) return; // double tap
    const session = answerPractice(phase.session, grade);
    setRevealed(false);
    if (session.queue.length === 0) {
      setPhase({ kind: 'summary', mode: phase.mode, session });
      setAnnouncement(`${GRADE_LABEL[grade]}. Batch complete.`);
    } else {
      setPhase({ kind: 'active', mode: phase.mode, session });
      const n = session.queue.length;
      setAnnouncement(`${GRADE_LABEL[grade]}. ${n === 1 ? '1 card' : `${String(n)} cards`} left.`);
    }
  }

  function handleFinish() {
    if (phase.kind !== 'active') return;
    if (phase.session.answers === 0) {
      setPhase({ kind: 'choose' }); // nothing to sum up: back to the choice
      return;
    }
    setPhase({ kind: 'summary', mode: phase.mode, session: phase.session });
    setAnnouncement('Practice finished.');
  }

  const titleId = `${id}-title`;
  const left = phase.kind === 'active' ? phase.session.queue.length : 0;
  const topic = decks?.recognition.topic;
  const empty = decks !== undefined && decks.recognition.items.length === 0;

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

      {topic && topic.length > 0 && (
        <p className="-mt-2 truncate text-sm text-neutral-600 dark:text-neutral-400">
          Topic: {topicLabel(topic)}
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

      {!decks && !loadError && <p role="status">Loading cards…</p>}

      {empty && (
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

      {decks && !empty && phase.kind === 'choose' && (
        <ModeChoice decks={decks} onChoose={chooseMode} />
      )}

      {current && (
        <>
          <p className="text-center text-sm text-neutral-600 dark:text-neutral-400">
            Practice does not change your review schedule.
          </p>
          {/* Keyed per answer: the same card can come straight back after "Again" (a batch of
              one), and it must start with a blank canvas. */}
          <StudyCard
            key={phase.kind === 'active' ? phase.session.answers : 0}
            item={current}
            revealed={revealed}
          />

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

      {decks && phase.kind === 'summary' && (
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex flex-1 flex-col justify-center gap-3 text-center">
            <h2 className="text-2xl font-bold">Practice finished</h2>
            <PracticeSummary session={phase.session} />
            <p className="text-neutral-600 dark:text-neutral-400">Nothing was saved.</p>
          </div>
          <button
            type="button"
            onClick={() => {
              startBatch(phase.mode, decks[phase.mode].items, pool);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Practice{' '}
            {Math.min(
              PRACTICE_BATCH_SIZE,
              pool.length > 0 ? pool.length : decks[phase.mode].items.length,
            )}{' '}
            more
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setPhase({ kind: 'choose' });
              }}
              className={SECONDARY}
            >
              Change mode
            </button>
            <button type="button" onClick={onHome} className={SECONDARY}>
              Done
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** One practice mode on the choice screen: what you see, what you give back. */
function ModeButton({
  title,
  prompt,
  promptLang,
  answer,
  answerLang,
  count,
  disabled,
  onChoose,
}: {
  readonly title: string;
  readonly prompt: string;
  readonly promptLang: string;
  readonly answer: string;
  readonly answerLang: string;
  readonly count: string;
  readonly disabled: boolean;
  readonly onChoose: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-count`}
      disabled={disabled}
      onClick={onChoose}
      className="flex min-h-14 w-full touch-manipulation items-center gap-4 rounded-xl border-2 border-grid-strong bg-paper-raised p-3 text-left disabled:opacity-50"
    >
      {/* What the card shows → what you answer, in two small copybook cells. */}
      <span aria-hidden="true" className="flex shrink-0 items-center gap-1">
        <span
          lang={promptLang}
          className="tianzige relative grid size-12 place-items-center text-2xl leading-none"
        >
          {prompt}
        </span>
        <span className="text-ink-faint">›</span>
        <span
          lang={answerLang}
          className="tianzige relative grid size-12 place-items-center text-2xl leading-none text-pen"
        >
          {answer}
        </span>
      </span>
      <span className="flex min-w-0 flex-col">
        <span id={`${id}-title`} className="text-lg font-bold">
          {title}
        </span>
        <span id={`${id}-count`} className="text-sm text-ink-soft">
          {count}
        </span>
      </span>
    </button>
  );
}

function ModeChoice({
  decks,
  onChoose,
}: {
  readonly decks: Decks;
  readonly onChoose: (mode: CardKind) => void;
}) {
  const recognition = decks.recognition.items.length;
  const writing = decks.production.items.length;
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex flex-1 flex-col justify-center gap-2">
        <h2 className="text-2xl font-bold tracking-tight">What do you want to practise?</h2>
        <p className="text-ink-soft">
          Each mode works on its own. Practice does not change your review schedule.
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <ModeButton
          title="Recognition"
          prompt="字"
          promptLang="zh-Hans"
          answer="zì"
          answerLang="zh-Latn-pinyin"
          count={`${String(recognition)} ${plural(recognition, 'card', 'cards')}: see the hanzi, recall pinyin and meaning.`}
          disabled={recognition === 0}
          onChoose={() => {
            onChoose('recognition');
          }}
        />
        <ModeButton
          title="Writing"
          prompt="zì"
          promptLang="zh-Latn-pinyin"
          answer="字"
          answerLang="zh-Hans"
          count={
            writing > 0
              ? `${String(writing)} ${plural(writing, 'word', 'words')}: see pinyin and meaning, write the hanzi.`
              : 'No words to write yet: a word needs a meaning and at most 4 characters.'
          }
          disabled={writing === 0}
          onChoose={() => {
            onChoose('production');
          }}
        />
      </div>
    </div>
  );
}

function PracticeSummary({ session }: { readonly session: PracticeSession<ReviewItem> }) {
  return (
    <dl
      className="mx-auto grid grid-cols-2 gap-x-6 gap-y-1 text-left"
      aria-label="Practice summary"
    >
      {/* Every term/value pair in a div group: a <dl> may hold groups or bare pairs, not both. */}
      <div className="contents">
        <dt>Answers</dt>
        <dd className="text-right tabular-nums">{session.answers}</dd>
      </div>
      {GRADES.map(({ grade, label }) => (
        <div key={grade} className="contents">
          <dt className="pl-3 text-neutral-600 dark:text-neutral-400">{label}</dt>
          <dd className="text-right tabular-nums">{session.byGrade[grade]}</dd>
        </div>
      ))}
    </dl>
  );
}
