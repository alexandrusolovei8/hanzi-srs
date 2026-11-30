// Free practice: cards outside the schedule, with no consequences. Nothing here touches FSRS or the
// ReviewLog; the session lives only in memory and is gone when the screen closes. Pure: randomness
// is injected like the clock.
import { Grade } from './card.ts';

/** Returns a number in [0, 1), like Math.random. Injected so tests are deterministic. */
export type Random = () => number;

export const PRACTICE_BATCH_SIZE = 20;

/** A copy of `items` in random order (Fisher–Yates). */
export function shuffle<T>(items: readonly T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    // Clamp: a faulty source returning 1 (or more) must not index past the end.
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export interface PracticeBatch<T> {
  readonly batch: readonly T[];
  /** What is left of the shuffled deck for the next batches. */
  readonly pool: readonly T[];
}

/**
 * The next batch: taken from the shuffled pool so that consecutive batches don't repeat cards
 * until every card has been practised; when the pool runs out, `all` is shuffled again.
 */
export function nextPracticeBatch<T>(
  pool: readonly T[],
  all: readonly T[],
  random: Random,
  size: number = PRACTICE_BATCH_SIZE,
): PracticeBatch<T> {
  const take = Math.max(1, Math.floor(size));
  const source = pool.length > 0 ? pool : shuffle(all, random);
  return { batch: source.slice(0, take), pool: source.slice(take) };
}

export interface PracticeSession<T> {
  /** Cards still to answer in this batch; the first one is shown. */
  readonly queue: readonly T[];
  /** Answers given (a card answered twice counts twice). */
  readonly answers: number;
  readonly byGrade: Readonly<Record<Grade, number>>;
}

export function startPractice<T>(batch: readonly T[]): PracticeSession<T> {
  return {
    queue: batch,
    answers: 0,
    byGrade: { [Grade.Again]: 0, [Grade.Hard]: 0, [Grade.Good]: 0, [Grade.Easy]: 0 },
  };
}

/**
 * Answers the current card. "Again" sends it to the end of the batch so it comes back; any other
 * grade removes it. The user can stop at any time (an all-"Again" batch never ends by itself).
 */
export function answerPractice<T>(session: PracticeSession<T>, grade: Grade): PracticeSession<T> {
  const [current, ...rest] = session.queue;
  if (current === undefined) return session;
  return {
    queue: grade === Grade.Again ? [...rest, current] : rest,
    answers: session.answers + 1,
    byGrade: { ...session.byGrade, [grade]: session.byGrade[grade] + 1 },
  };
}
