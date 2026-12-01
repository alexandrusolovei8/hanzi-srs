import type { Card, CardLookup, Grade, ReviewLog } from '../../domain/card.ts';
import type { Deck } from '../../domain/deck.ts';
import { studyDay, type DaySettings, type StudyDay } from '../../domain/day.ts';
import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import type { ReviewSession } from '../../domain/meta.ts';
import type { Word } from '../../domain/word.ts';
import {
  buildQueue,
  countNewIntroduced,
  countReviewsDone,
  DEFAULT_QUEUE_SETTINGS,
  type QueueSettings,
  type ReviewQueue,
} from '../../domain/queue.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import { queueCandidates } from '../../domain/production.ts';
import { rateCard, type Scheduler } from '../../domain/scheduler.ts';
import { summarizeSession, type SessionSummary } from '../../domain/session.ts';
import type { PendingRating } from '../../domain/pending.ts';
import { readStoredSettings, type StudySettings } from '../../domain/settings.ts';
import { reviewedToday, type ReviewedToday } from '../../domain/stats.ts';
import type { HanziDb } from '../database.ts';
import type { RepoError } from './errors.ts';
import { createMetaRepository } from './meta.ts';
import { readTopic } from './topic.ts';

/** The card to show now, with the word it asks about. */
export interface ReviewItem {
  readonly card: Card;
  readonly word: Word;
}

export interface ReviewState {
  readonly day: StudyDay;
  /** The deck the queue is limited to; undefined for "All decks". */
  readonly topic: Deck | undefined;
  readonly session: ReviewSession;
  readonly queue: ReviewQueue;
  /** The first card of the queue with its word; undefined when the queue is empty. */
  readonly current: ReviewItem | undefined;
  readonly summary: SessionSummary;
  /** The study settings the queue was built with (the review screen's scheduler uses them). */
  readonly settings: StudySettings;
}

export interface ReviewOverview {
  /** The deck the queue is limited to; undefined for "All decks". */
  readonly topic: Deck | undefined;
  readonly queue: ReviewQueue;
  readonly sessionInProgress: boolean;
  /** Home statistics: cards and ratings of the study day, across all decks. */
  readonly reviewedToday: ReviewedToday;
}

/** Options of load/peek. */
export interface ReviewReadOptions {
  /**
   * A rating in its undo window: the queue, limits, sibling rule, summary and statistics see it
   * as if it were saved (SPEC §5 "Review session"). TODO(M4b): ignored by the stubs.
   */
  readonly pending?: PendingRating | undefined;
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

  /** The study settings stored on this device (SPEC §5 "Settings"), defaults for what is missing. */
  async function studySettings(): Promise<StudySettings> {
    return readStoredSettings(await meta.get('settings'));
  }

  /**
   * The day settings: the stored cutoff hour in the browser's time zone (`defaultTimeZone`). The
   * legacy `daySettings` meta key is not read.
   */
  async function daySettings(defaultTimeZone: string): Promise<DaySettings> {
    return { timeZone: defaultTimeZone, cutoffHour: (await studySettings()).cutoffHour };
  }

  /** What the queue needs: explicit settings (tests) win over the stored ones. */
  function queueSettings(
    stored: StudySettings,
    explicit: QueueSettings | undefined,
  ): QueueSettings {
    return (
      explicit ?? {
        ...DEFAULT_QUEUE_SETTINGS,
        newPerDay: stored.newPerDay,
        maxReviewsPerDay: stored.maxReviewsPerDay,
      }
    );
  }

  const inDay = (session: ReviewSession | undefined, day: StudyDay): session is ReviewSession =>
    session !== undefined && session.startedAt >= day.start && session.startedAt < day.end;

  /** The stored session if it started in the current study day; otherwise a new one from now. */
  async function currentSession(day: StudyDay, now: number): Promise<ReviewSession> {
    const stored = await meta.get('session');
    if (inDay(stored, day)) return stored;
    const session = { startedAt: now };
    await meta.set('session', session);
    return session;
  }

  /**
   * Queue + current item + today's logs, limited to the topic's words when there is one. The new
   * card limit stays global: it counts today's logs of every deck, so switching topics does not
   * unlock more new cards. Must run inside a transaction over words/cards/logs.
   */
  async function readQueue(
    now: number,
    day: StudyDay,
    settings: QueueSettings,
    topic: Deck | undefined,
  ) {
    const [words, allCards, todayLogs] = await Promise.all([
      db.words
        .filter((w) => !isDeleted(w) && (topic === undefined || w.deckId === topic.id))
        .toArray(),
      db.cards.filter((c) => !isDeleted(c)).toArray(),
      db.reviewLogs.where('reviewedAt').between(day.start, day.end, true, false).toArray(),
    ]);
    // The cards today's logs belong to, inactive ones included: a duplicate deactivated by a merge
    // keeps its logs, and they count for the active card of the same word and kind.
    const logCards = await db.cards.bulkGet([...new Set(todayLogs.map((l) => l.cardId))]);
    const lookup: CardLookup = new Map(
      logCards.filter((c): c is Card => c !== undefined).map((c) => [c.id, c]),
    );
    // Deleting a word soft-deletes its cards, so this only guards against inconsistent data
    // (e.g. a hand-edited backup): a card is never shown without its word.
    const wordById = new Map(words.map((w) => [w.id, w]));
    // Production eligibility, "write it after you have seen it", and one card per word per day.
    const cards = queueCandidates({
      cards: allCards.filter((c) => wordById.has(c.wordId)),
      wordById,
      logs: todayLogs,
      day,
      lookup,
    });
    const queue = buildQueue({
      cards,
      now,
      day,
      newIntroducedToday: countNewIntroduced(todayLogs, day, lookup),
      reviewsDoneToday: countReviewsDone(todayLogs, day, lookup),
      settings,
    });
    const first = queue.cards[0];
    const word = first && wordById.get(first.wordId);
    const current = first && word ? { card: first, word } : undefined;
    return { queue, current, todayLogs, lookup };
  }

  const sinceStart = (logs: readonly ReviewLog[], session: ReviewSession) =>
    logs.filter((l) => l.reviewedAt >= session.startedAt);

  return {
    daySettings,

    /** Loads (or starts / resumes) today's session and the current queue, in one transaction. */
    async load(
      defaultTimeZone: string,
      settings?: QueueSettings,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
      _options: ReviewReadOptions = {},
    ): Promise<ReviewState> {
      const tables = [db.decks, db.words, db.cards, db.reviewLogs, db.meta];
      return db.transaction('rw', tables, async () => {
        const now = deps.clock.now();
        const stored = await studySettings();
        const day = studyDay(now, { timeZone: defaultTimeZone, cutoffHour: stored.cutoffHour });
        const session = await currentSession(day, now);
        const topic = await readTopic(db, { clearStale: true });
        const { queue, current, todayLogs, lookup } = await readQueue(
          now,
          day,
          queueSettings(stored, settings),
          topic,
        );
        const summary = summarizeSession(sinceStart(todayLogs, session), lookup);
        return { day, topic, session, queue, current, summary, settings: stored };
      });
    },

    /**
     * What the home screen shows: the current queue and whether a session is under way (started
     * today with at least one rating). Read-only: unlike load, it never starts a session.
     */
    async peek(
      defaultTimeZone: string,
      settings?: QueueSettings,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
      _options: ReviewReadOptions = {},
    ): Promise<ReviewOverview> {
      const tables = [db.decks, db.words, db.cards, db.reviewLogs, db.meta];
      return db.transaction('r', tables, async () => {
        const now = deps.clock.now();
        const study = await studySettings();
        const day = studyDay(now, { timeZone: defaultTimeZone, cutoffHour: study.cutoffHour });
        const stored = await meta.get('session');
        // Read-only: a stale topic reads as "All decks" here and is cleared by the next load.
        const topic = await readTopic(db, { clearStale: false });
        const { queue, todayLogs, lookup } = await readQueue(
          now,
          day,
          queueSettings(study, settings),
          topic,
        );
        const inProgress = inDay(stored, day) && sinceStart(todayLogs, stored).length > 0;
        return {
          topic,
          queue,
          sessionInProgress: inProgress,
          // TODO(M4b): all decks, plus the pending rating. Stub: today's logs as read.
          reviewedToday: reviewedToday(todayLogs, day, lookup),
        };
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

    /**
     * Rates a card without saving it (SPEC §5 "Review session"): reads the card and computes the
     * next state at the tap. The result is the pending rating that commit() saves.
     * TODO(M4b): stub — still saves at once, as rate() does (the M4a behavior).
     */
    async prepare(
      scheduler: Scheduler,
      cardId: string,
      grade: Grade,
      durationMs: number,
    ): Promise<Result<PendingRating, RepoError>> {
      try {
        const pending = await db.transaction('rw', [db.cards, db.reviewLogs], async () => {
          const current = await db.cards.get(cardId);
          if (!current || isDeleted(current))
            throw new AbortRating({ kind: 'not-found', id: cardId });
          const rated = rateCard(scheduler, deps, current, grade, durationMs);
          if (!rated.ok) throw new AbortRating({ kind: 'scheduler', error: rated.error });
          await db.cards.put(rated.value.card);
          await db.reviewLogs.add(rated.value.log);
          return { ...rated.value, expectedUpdatedAt: current.updatedAt };
        });
        return ok(pending);
      } catch (e) {
        if (e instanceof AbortRating) return err(e.repoError);
        return err({ kind: 'write-failed', message: e instanceof Error ? e.message : String(e) });
      }
    },

    /**
     * Saves a pending rating: card + ReviewLog in one transaction, refused with 'stale' when the
     * stored card no longer has expectedUpdatedAt. TODO(M4b): stub — prepare() already saved.
     */
    // eslint-disable-next-line @typescript-eslint/require-await -- TODO(M4b): stub
    async commit(pending: PendingRating): Promise<Result<Card, RepoError>> {
      return ok(pending.card);
    },

    /** Ends the session (after the summary). The next load starts a new one. */
    async finishSession(): Promise<void> {
      await meta.remove('session');
    },
  };
}

export type ReviewRepository = ReturnType<typeof createReviewRepository>;
