// Statistics (SPEC §5 "Statistics"): home's "reviewed today" and the Statistics screen, computed
// from the append-only ReviewLog and the cards.
import {
  CardState,
  Grade,
  logGroupKey,
  type Card,
  type CardLookup,
  type ReviewLog,
} from './card.ts';
import { studyDay, type DaySettings, type StudyDay } from './day.ts';
import { isDeleted } from './entity.ts';
import { isDrawable } from './production.ts';
import { weakWords, type WeakWord } from './weakWords.ts';
import type { Word } from './word.ts';

export interface ReviewedToday {
  /** Distinct cards rated, per word and kind (`cardGroupKey`): merged duplicates count once. */
  readonly cards: number;
  /** Ratings given (a card rated twice counts twice). */
  readonly ratings: number;
}

/**
 * What was reviewed in `day`, across all decks. `logs` may include logs outside the day (ignored);
 * the lookup must include inactive cards. The caller adds the pending rating's log, if any.
 */
export function reviewedToday(
  logs: readonly ReviewLog[],
  day: StudyDay,
  lookup: CardLookup = new Map(),
): ReviewedToday {
  const inDay = logs.filter((l) => l.reviewedAt >= day.start && l.reviewedAt < day.end);
  return {
    cards: new Set(inDay.map((l) => logGroupKey(l, lookup))).size,
    ratings: inDay.length,
  };
}

/** The Statistics screen shows 12 weeks of activity, Monday first. */
export const HEATMAP_WEEKS = 12;
export const FORECAST_DAYS = 7;
/** Window of the retention figure and of the weak words, in study days (today included). */
export const RECENT_DAYS = 30;
const WEAK_WORDS_SHOWN = 10;
/** Streaks look no further back than this: a damaged date (1970) must not stall the screen. */
const MAX_HISTORY_DAYS = 3660;

export interface DayCount {
  /** Study day, "YYYY-MM-DD". */
  readonly key: string;
  readonly count: number;
}

export interface Statistics {
  /** Consecutive study days with a review, up to today (or yesterday: today is not over). */
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly totalReviews: number;
  /** Ratings per study day, from the Monday 11 weeks ago to today. */
  readonly activity: readonly DayCount[];
  /** Scheduled reviews per study day, today (overdue included) first. */
  readonly forecast: readonly DayCount[];
  /** Share of Review-state cards remembered (not "Again") in the recent window; 0–1. */
  readonly retention: number | undefined;
  /** How many reviews `retention` is computed from. */
  readonly retentionReviews: number;
  readonly weakWords: readonly WeakWord[];
}

export interface StatisticsInput {
  readonly now: number;
  readonly daySettings: DaySettings;
  /** Active words of every deck. */
  readonly words: readonly Word[];
  /** Every card, inactive ones included (their logs still count). */
  readonly cards: readonly Card[];
  readonly logs: readonly ReviewLog[];
}

/** Weekday of a study-day key, Monday = 0. */
export function weekdayOf(key: string): number {
  return (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * The study days from today backwards, each with its number of ratings: far enough to hold every
 * log and at least `minimum` days. Logs dated after today (a clock that was ahead) are left out.
 */
function history(
  input: StatisticsInput,
  today: StudyDay,
  minimum: number,
): { readonly day: StudyDay; readonly count: number }[] {
  const times = input.logs
    .map((l) => l.reviewedAt)
    .filter((t) => t < today.end)
    .sort((a, b) => b - a);
  const days: { day: StudyDay; count: number }[] = [];
  let day = today;
  let next = 0;
  while (days.length < MAX_HISTORY_DAYS && (days.length < minimum || next < times.length)) {
    let count = 0;
    while (next < times.length && (times[next] as number) >= day.start) {
      count++;
      next++;
    }
    days.push({ day, count });
    day = studyDay(day.start - 1, input.daySettings);
  }
  return days;
}

/** Current and best run of days with a review; `counts` starts at today. */
export function streaks(counts: readonly number[]): { current: number; best: number } {
  let best = 0;
  let run = 0;
  for (const count of counts) {
    run = count > 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  // A day that has not been studied yet does not break the streak until it is over.
  let current = 0;
  for (let i = counts[0] === 0 ? 1 : 0; i < counts.length && (counts[i] as number) > 0; i++) {
    current++;
  }
  return { current, best };
}

/** Heatmap intensity 0–4 of a day, relative to the busiest day shown. */
export function heatLevel(count: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((count / max) * 4)) as 1 | 2 | 3 | 4;
}

/**
 * Scheduled (not New) cards of active words per study day: day 0 takes everything due before
 * today's cutoff, overdue included. New cards depend on the daily limit and are left out.
 */
function forecast(input: StatisticsInput, today: StudyDay): DayCount[] {
  const words = new Map(input.words.map((w) => [w.id, w]));
  const due = input.cards.flatMap((card) => {
    const word = words.get(card.wordId);
    const scheduled = !isDeleted(card) && card.state !== CardState.New;
    const shown = word !== undefined && (card.kind === 'recognition' || isDrawable(word));
    return scheduled && shown ? [card.dueAt] : [];
  });
  const days: DayCount[] = [];
  let day = today;
  for (let i = 0; i < FORECAST_DAYS; i++) {
    const from = i === 0 ? -Infinity : day.start;
    const { end } = day;
    days.push({ key: day.key, count: due.filter((t) => t >= from && t < end).length });
    day = studyDay(end, input.daySettings);
  }
  return days;
}

export function buildStatistics(input: StatisticsInput): Statistics {
  const today = studyDay(input.now, input.daySettings);
  const heatmapDays = (HEATMAP_WEEKS - 1) * 7 + weekdayOf(today.key) + 1;
  const days = history(input, today, Math.max(heatmapDays, RECENT_DAYS));
  const { current, best } = streaks(days.map((d) => d.count));

  const since = (days[RECENT_DAYS - 1] as (typeof days)[number]).day.start;
  const recalls = input.logs.filter(
    (l) => l.fsrs.state === CardState.Review && l.reviewedAt >= since && l.reviewedAt < today.end,
  );
  const remembered = recalls.filter((l) => l.rating !== Grade.Again).length;

  const lookup: CardLookup = new Map(input.cards.map((c) => [c.id, c]));
  return {
    currentStreak: current,
    bestStreak: best,
    totalReviews: input.logs.length,
    activity: days
      .slice(0, heatmapDays)
      .reverse()
      .map(({ day, count }) => ({ key: day.key, count })),
    forecast: forecast(input, today),
    retention: recalls.length === 0 ? undefined : remembered / recalls.length,
    retentionReviews: recalls.length,
    weakWords: weakWords({
      words: input.words,
      cards: input.cards,
      logs: input.logs,
      lookup,
      since,
    }).slice(0, WEAK_WORDS_SHOWN),
  };
}
