import type { Card, Grade, ReviewLog } from '../../domain/card.ts';
import {
  DEFAULT_CUTOFF_HOUR,
  studyDay,
  type DaySettings,
  type StudyDay,
} from '../../domain/day.ts';
import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import type { ReviewSession } from '../../domain/meta.ts';
import type { Word } from '../../domain/word.ts';
import {
  buildQueue,
  countNewIntroduced,
  DEFAULT_QUEUE_SETTINGS,
  type QueueSettings,
  type ReviewQueue,
} from '../../domain/queue.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import { rateCard, type Scheduler } from '../../domain/scheduler.ts';
import { summarizeSession, type SessionSummary } from '../../domain/session.ts';
import type { HanziDb } from '../database.ts';
import type { RepoError } from './errors.ts';
import { createMetaRepository } from './meta.ts';

/** The card to show now, with the word it asks about. */
export interface ReviewItem {
  readonly card: Card;
  readonly word: Word;
}

export interface ReviewState {
  readonly day: StudyDay;
  readonly session: ReviewSession;
  readonly queue: ReviewQueue;
  /** The first card of the queue with its word; undefined when the queue is empty. */
  readonly current: ReviewItem | undefined;
  readonly summary: SessionSummary;
}

/** Thrown inside the transaction to roll it back; carries the Result error out. */
class AbortRating extends Error {
  readonly repoError: RepoError;
  constructor(repoError: RepoError) {
    super('rating aborted');
    this.repoError = repoError;
  }
}

/**
 * Review session state lives in the database, never in memory: the queue is rebuilt from cards and
 * ReviewLogs on every load, and the session start is stored in `meta`. Closing the app mid-session
 * and reopening it resumes exactly where it was.
 */
export function createReviewRepository(db: HanziDb, deps: EntityDeps) {
  const meta = createMetaRepository(db);

  async function daySettings(defaultTimeZone: string): Promise<DaySettings> {
    return (
      (await meta.get('daySettings')) ?? {
        timeZone: defaultTimeZone,
        cutoffHour: DEFAULT_CUTOFF_HOUR,
      }
    );
  }

  /** The stored session if it started in the current study day; otherwise a new one from now. */
  async function currentSession(day: StudyDay, now: number): Promise<ReviewSession> {
    const stored = await meta.get('session');
    if (stored && stored.startedAt >= day.start && stored.startedAt < day.end) return stored;
    const session = { startedAt: now };
    await meta.set('session', session);
    return session;
  }

  return {
    daySettings,

    /** Loads (or starts / resumes) today's session and the current queue, in one transaction. */
    async load(
      defaultTimeZone: string,
      settings: QueueSettings = DEFAULT_QUEUE_SETTINGS,
    ): Promise<ReviewState> {
      return db.transaction('rw', [db.words, db.cards, db.reviewLogs, db.meta], async () => {
        const now = deps.clock.now();
        const day = studyDay(now, await daySettings(defaultTimeZone));
        const session = await currentSession(day, now);
        const [words, allCards, todayLogs] = await Promise.all([
          db.words.filter((w) => !isDeleted(w)).toArray(),
          db.cards.filter((c) => !isDeleted(c)).toArray(),
          db.reviewLogs.where('reviewedAt').between(day.start, day.end, true, false).toArray(),
        ]);
        // Deleting a word soft-deletes its cards, so this only guards against inconsistent data
        // (e.g. a hand-edited backup): a card is never shown without its word.
        const wordById = new Map(words.map((w) => [w.id, w]));
        const cards = allCards.filter((c) => wordById.has(c.wordId));
        const queue = buildQueue({
          cards,
          now,
          day,
          newIntroducedToday: countNewIntroduced(todayLogs, day),
          settings,
        });
        const sessionLogs = todayLogs.filter((l: ReviewLog) => l.reviewedAt >= session.startedAt);
        const first = queue.cards[0];
        const word = first && wordById.get(first.wordId);
        const current = first && word ? { card: first, word } : undefined;
        return { day, session, queue, current, summary: summarizeSession(sessionLogs) };
      });
    },

    /**
     * Rates a card: reads it, computes the next state and writes the updated card AND its
     * ReviewLog in ONE transaction — both are saved or neither is.
     */
    async rate(
      scheduler: Scheduler,
      cardId: string,
      grade: Grade,
      durationMs: number,
    ): Promise<Result<Card, RepoError>> {
      try {
        const card = await db.transaction('rw', [db.cards, db.reviewLogs], async () => {
          const current = await db.cards.get(cardId);
          if (!current || isDeleted(current))
            throw new AbortRating({ kind: 'not-found', id: cardId });
          const rated = rateCard(scheduler, deps, current, grade, durationMs);
          if (!rated.ok) throw new AbortRating({ kind: 'scheduler', error: rated.error });
          await db.cards.put(rated.value.card);
          await db.reviewLogs.add(rated.value.log);
          return rated.value.card;
        });
        return ok(card);
      } catch (e) {
        if (e instanceof AbortRating) return err(e.repoError);
        return err({ kind: 'write-failed', message: e instanceof Error ? e.message : String(e) });
      }
    },

    /** Ends the session (after the summary). The next load starts a new one. */
    async finishSession(): Promise<void> {
      await meta.remove('session');
    },
  };
}

export type ReviewRepository = ReturnType<typeof createReviewRepository>;
