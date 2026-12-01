// Read-only tools over a validated backup. Pure: the backup, the time and the time zone are
// arguments, so they are tested without files. Text from the backup goes through cleanText.
import type { Backup } from '../../src/db/backup/format.ts';
import type { Card, CardLookup, CardKind, ReviewLog } from '../../src/domain/card.ts';
import { studyDay, type StudyDay } from '../../src/domain/day.ts';
import type { Deck } from '../../src/domain/deck.ts';
import { assembleDueQueue } from '../../src/domain/dueQueue.ts';
import { isDeleted } from '../../src/domain/entity.ts';
import { DEFAULT_QUEUE_SETTINGS, type QueueSettings } from '../../src/domain/queue.ts';
import { err, ok, type Result } from '../../src/domain/result.ts';
import { DEFAULT_SETTINGS } from '../../src/domain/settings.ts';
import { weakWords } from '../../src/domain/weakWords.ts';
import type { Word } from '../../src/domain/word.ts';
import { cleanText, TEXT_LIMITS } from '../text.ts';

const DAY_MS = 24 * 60 * 60_000;
/** Most decks listed by list_decks. */
export const MAX_DECKS_LISTED = 100;

export interface ToolContext {
  readonly now: number;
  readonly timeZone: string;
  /** Backup file name, reported with every result. */
  readonly backupName: string;
}

/**
 * Study settings are device-local and not part of backups (SPEC §5 "Settings"), so the server
 * uses the defaults and says so in every result.
 */
const SETTINGS: QueueSettings = {
  ...DEFAULT_QUEUE_SETTINGS,
  newPerDay: DEFAULT_SETTINGS.newPerDay,
  maxReviewsPerDay: DEFAULT_SETTINGS.maxReviewsPerDay,
};
const SETTINGS_NOTE =
  'Daily limits use the default settings (the app keeps its settings on the device, not in backups).';

/** The backup's active data, as the app would load it. */
interface View {
  readonly decks: readonly Deck[];
  /** Active words of active decks. */
  readonly words: readonly Word[];
  readonly activeCards: readonly Card[];
  /** Every card, inactive ones included (logs of merged duplicates). */
  readonly lookup: CardLookup;
  readonly logs: readonly ReviewLog[];
  readonly day: StudyDay;
}

function view(backup: Backup, ctx: ToolContext): View {
  const decks = backup.decks.filter((d) => !isDeleted(d));
  const deckIds = new Set(decks.map((d) => d.id));
  return {
    decks,
    words: backup.words.filter((w) => !isDeleted(w) && deckIds.has(w.deckId)),
    activeCards: backup.cards.filter((c) => !isDeleted(c)),
    lookup: new Map(backup.cards.map((c) => [c.id, c])),
    logs: backup.reviewLogs,
    day: studyDay(ctx.now, { timeZone: ctx.timeZone, cutoffHour: DEFAULT_SETTINGS.cutoffHour }),
  };
}

function dueQueue(v: View, words: readonly Word[], now: number) {
  return assembleDueQueue({
    words,
    cards: v.activeCards,
    todayLogs: v.logs.filter((l) => l.reviewedAt >= v.day.start && l.reviewedAt < v.day.end),
    lookup: v.lookup,
    now,
    day: v.day,
    settings: SETTINGS,
  });
}

function source(backup: Backup, ctx: ToolContext) {
  return {
    backupFile: ctx.backupName,
    exportedAt: new Date(backup.exportedAt).toISOString(),
  };
}

function selectWords(v: View, deckId: string | undefined): Result<readonly Word[], string> {
  if (deckId === undefined) return ok(v.words);
  if (!v.decks.some((d) => d.id === deckId)) {
    return err(`No deck with id ${deckId} in the backup: call list_decks.`);
  }
  return ok(v.words.filter((w) => w.deckId === deckId));
}

const wordText = (w: Word) => ({
  hanzi: cleanText(w.hanzi, TEXT_LIMITS.hanzi),
  pinyin: cleanText(w.pinyin, TEXT_LIMITS.pinyin),
  meaning: cleanText(w.meaning, TEXT_LIMITS.meaning),
});

const STATE_NAMES = ['new', 'learning', 'review', 'relearning'] as const;

export function listDecks(backup: Backup, ctx: ToolContext) {
  const v = view(backup, ctx);
  const sorted = [...v.decks].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const decks = sorted.slice(0, MAX_DECKS_LISTED).map((deck) => {
    const words = v.words.filter((w) => w.deckId === deck.id);
    const { queue } = dueQueue(v, words, ctx.now);
    return {
      id: deck.id,
      name: cleanText(deck.name, TEXT_LIMITS.deckName),
      words: words.length,
      dueNow: queue.counts,
    };
  });
  return {
    ...source(backup, ctx),
    studyDay: v.day.key,
    decks,
    decksNotListed: sorted.length - decks.length,
    note: SETTINGS_NOTE,
  };
}

export function dueSummary(
  backup: Backup,
  input: { readonly deckId?: string | undefined; readonly limit: number },
  ctx: ToolContext,
): Result<object, string> {
  const v = view(backup, ctx);
  const words = selectWords(v, input.deckId);
  if (!words.ok) return words;
  const { queue, wordById } = dueQueue(v, words.value, ctx.now);
  const next = queue.cards.slice(0, input.limit).flatMap((card) => {
    const word = wordById.get(card.wordId);
    if (!word) return [];
    const kind: CardKind = card.kind;
    return [{ ...wordText(word), kind, state: STATE_NAMES[card.state] }];
  });
  return ok({
    ...source(backup, ctx),
    studyDay: v.day.key,
    timeZone: ctx.timeZone,
    counts: queue.counts,
    ...(queue.reviewLimitReached === undefined
      ? {}
      : { reviewLimitReached: queue.reviewLimitReached }),
    ...(queue.waitUntil === undefined
      ? {}
      : { comeBackAt: new Date(queue.waitUntil).toISOString() }),
    next,
    note: SETTINGS_NOTE,
  });
}

export function weakWordsSummary(
  backup: Backup,
  input: { readonly deckId?: string | undefined; readonly days: number; readonly limit: number },
  ctx: ToolContext,
): Result<object, string> {
  const v = view(backup, ctx);
  const words = selectWords(v, input.deckId);
  if (!words.ok) return words;
  const ranked = weakWords({
    words: words.value,
    // Inactive duplicates too: their lapses count once per word and kind.
    cards: backup.cards,
    logs: v.logs,
    lookup: v.lookup,
    since: ctx.now - input.days * DAY_MS,
  });
  return ok({
    ...source(backup, ctx),
    days: input.days,
    words: ranked.slice(0, input.limit).map((w) => ({
      ...wordText(w.word),
      again: w.again,
      ratings: w.ratings,
      lapses: w.lapses,
    })),
    moreWords: Math.max(0, ranked.length - input.limit),
  });
}
