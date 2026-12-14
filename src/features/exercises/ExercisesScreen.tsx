import { useId, useState } from 'react';
import { EXERCISE_BANK } from '../../domain/exercises/bank.ts';
import {
  ALL_LESSONS,
  countsFor,
  matchBoards,
  pickItems,
  ROUND_SIZE,
  vocabFor,
} from '../../domain/exercises/exercises.ts';
import type {
  DialogueItem,
  ExerciseBank,
  ExerciseKind,
  FillBlankSet,
  ReorderItem,
  VocabWord,
} from '../../domain/exercises/types.ts';
import type { Random } from '../../domain/practice.ts';
import { systemRandom } from '../../platform/system.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { pinyinAnnotate, type Annotate } from './annotate.ts';
import { DialogueTask } from './DialogueTask.tsx';
import { FillTask } from './FillTask.tsx';
import { MatchTask } from './MatchTask.tsx';
import { ReorderTask } from './ReorderTask.tsx';

export interface ExercisesScreenProps {
  readonly onHome: () => void;
  /** Injectable for tests; the course bank, Math.random and pinyin-pro by default. */
  readonly bank?: ExerciseBank | undefined;
  readonly random?: Random | undefined;
  readonly annotate?: Annotate | undefined;
}

/** The exam's question types, in exam order (the composition is left out). */
const KINDS: readonly { kind: ExerciseKind; zh: string; label: string }[] = [
  { kind: 'match', zh: '连线', label: 'Match words and pinyin' },
  { kind: 'fill', zh: '选词填空', label: 'Fill in the blanks' },
  { kind: 'reorder', zh: '连词成句', label: 'Put the words in order' },
  { kind: 'dialogue', zh: '完成对话', label: 'Complete the dialogue' },
];

/** A round's items, typed per kind. */
type Round =
  | { readonly kind: 'match'; readonly items: readonly (readonly VocabWord[])[] }
  | { readonly kind: 'fill'; readonly items: readonly FillBlankSet[] }
  | { readonly kind: 'reorder'; readonly items: readonly ReorderItem[] }
  | { readonly kind: 'dialogue'; readonly items: readonly DialogueItem[] };

interface Score {
  readonly right: number;
  readonly total: number;
}

type Phase =
  | { readonly kind: 'choose' }
  | {
      readonly kind: 'active';
      readonly round: Round;
      readonly index: number;
      readonly score: Score;
    }
  | { readonly kind: 'summary'; readonly round: Round; readonly score: Score };

function buildRound(bank: ExerciseBank, kind: ExerciseKind, lesson: string, random: Random): Round {
  switch (kind) {
    case 'match':
      return { kind, items: matchBoards(vocabFor(bank, lesson), random, ROUND_SIZE.match) };
    case 'fill':
      return { kind, items: pickItems(bank.fill, lesson, random, ROUND_SIZE.fill) };
    case 'reorder':
      return { kind, items: pickItems(bank.reorder, lesson, random, ROUND_SIZE.reorder) };
    case 'dialogue':
      return { kind, items: pickItems(bank.dialogue, lesson, random, ROUND_SIZE.dialogue) };
  }
}

const SECONDARY =
  'min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-3 font-medium';

/**
 * Exam practice: the four question types of the mid-term exam (minus the composition), with
 * the course vocabulary. Pick a lesson and a type, then a short round with feedback after each
 * item. Nothing is saved: it does not touch cards, reviews or the backup.
 */
export default function ExercisesScreen({
  onHome,
  bank = EXERCISE_BANK,
  random = systemRandom,
  annotate = pinyinAnnotate,
}: ExercisesScreenProps) {
  const id = useId();
  const [lesson, setLesson] = useState(ALL_LESSONS);
  const [showPinyin, setShowPinyin] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: 'choose' });
  /** Bumped per round so the same item drawn again starts fresh. */
  const [roundNo, setRoundNo] = useState(0);

  const counts = countsFor(bank, lesson);
  const titleId = `${id}-title`;
  const lessonId = `${id}-lesson`;

  function start(kind: ExerciseKind) {
    const round = buildRound(bank, kind, lesson, random);
    if (round.items.length === 0) return;
    setRoundNo((n) => n + 1);
    setPhase({ kind: 'active', round, index: 0, score: { right: 0, total: 0 } });
  }

  function done(right: number, total: number) {
    if (phase.kind !== 'active') return;
    const score = { right: phase.score.right + right, total: phase.score.total + total };
    const index = phase.index + 1;
    setPhase(
      index < phase.round.items.length
        ? { kind: 'active', round: phase.round, index, score }
        : { kind: 'summary', round: phase.round, score },
    );
  }

  /** The current item's component, keyed so that every item starts with a fresh state. */
  function renderTask(round: Round, index: number) {
    const key = `${String(roundNo)}-${String(index)}`;
    const common = { random, annotate, showPinyin, onDone: done };
    switch (round.kind) {
      case 'match': {
        const item = round.items[index];
        return item && <MatchTask key={key} {...common} item={item} />;
      }
      case 'fill': {
        const item = round.items[index];
        return item && <FillTask key={key} {...common} item={item} />;
      }
      case 'reorder': {
        const item = round.items[index];
        return item && <ReorderTask key={key} {...common} item={item} />;
      }
      case 'dialogue': {
        const item = round.items[index];
        return item && <DialogueTask key={key} {...common} item={item} />;
      }
    }
  }

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Exercises" titleId={titleId} onBack={onHome}>
        {phase.kind === 'active' && (
          <p className="text-sm font-semibold tabular-nums">
            {phase.index + 1} / {phase.round.items.length}
          </p>
        )}
        <button
          type="button"
          aria-pressed={showPinyin}
          onClick={() => {
            setShowPinyin(!showPinyin);
          }}
          className={SECONDARY}
        >
          Pinyin
        </button>
      </ScreenHeader>

      {phase.kind === 'choose' && (
        <div className="flex flex-1 flex-col gap-4">
          <p className="text-neutral-600 dark:text-neutral-300">
            Exam-style practice with the course vocabulary. Nothing here changes your cards.
          </p>
          <div className="flex flex-col gap-1">
            <label htmlFor={lessonId} className="font-medium">
              Lesson
            </label>
            <select
              id={lessonId}
              value={lesson}
              onChange={(event) => {
                setLesson(event.target.value);
              }}
              className="min-h-11 rounded-lg border border-neutral-500 bg-transparent px-2"
            >
              <option value={ALL_LESSONS}>All lessons</option>
              {bank.lessons.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </div>
          <ul className="mt-auto flex flex-col gap-3">
            {KINDS.map(({ kind, zh, label }) => (
              <li key={kind}>
                <button
                  type="button"
                  disabled={kind === 'match' ? counts.match < 2 : counts[kind] === 0}
                  onClick={() => {
                    start(kind);
                  }}
                  className="flex min-h-14 w-full touch-manipulation items-center justify-between gap-3 rounded-xl border-2 border-red-700 px-4 text-left disabled:opacity-40"
                >
                  <span>
                    <span lang="zh-CN" className="text-xl font-semibold">
                      {zh}
                    </span>
                    <span className="block text-sm">{label}</span>
                  </span>
                  <span className="text-sm text-neutral-600 tabular-nums dark:text-neutral-300">
                    {counts[kind]} {kind === 'match' ? 'words' : kind === 'fill' ? 'sets' : 'items'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {phase.kind === 'active' && renderTask(phase.round, phase.index)}

      {phase.kind === 'summary' && (
        <div className="flex flex-1 flex-col gap-4">
          <div
            role="status"
            aria-live="polite"
            className="flex flex-1 flex-col justify-center gap-2 text-center"
          >
            <h2 className="text-2xl font-bold">Round complete</h2>
            <p className="text-lg">
              {phase.score.right} of {phase.score.total} right
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              start(phase.round.kind);
            }}
            className={`${BIG_BUTTON} bg-red-700`}
          >
            Another round
          </button>
          <button
            type="button"
            onClick={() => {
              setPhase({ kind: 'choose' });
            }}
            className={`${SECONDARY} min-h-14`}
          >
            Choose another exercise
          </button>
        </div>
      )}
    </section>
  );
}
