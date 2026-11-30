// Merging two copies of the user data (e.g. this device and a backup from another device) without
// a server. Pure and clock-free: the result depends only on the two inputs, so merging is
// idempotent, commutative and associative (see SPEC §5 "Merge" and the property tests).
//
// Phase 1 joins every id with a total order per entity (a "max", so a semilattice).
// Phase 2 normalizes the joined data: deck cascade, duplicate words, derived card activity. Every
// value phase 2 writes is a function of fields phase 1 compares, so normalizing never changes the
// outcome of a later join.
import { cardGroupKey, type Card, type ReviewLog } from './card.ts';
import type { Deck } from './deck.ts';
import { isDeleted, type EntityBase } from './entity.ts';
import type { Word } from './word.ts';

/** The user data that is merged (and backed up). Characters are derived; `meta` is device-local. */
export interface SyncData {
  readonly decks: readonly Deck[];
  readonly words: readonly Word[];
  readonly cards: readonly Card[];
  readonly reviewLogs: readonly ReviewLog[];
}

/** JSON with object keys sorted, `undefined` properties dropped: a stable tie-breaker. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
    const entries = Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(entries);
  });
}

type Compare<T> = (a: T, b: T) => number;

const cmpNum = (a: number, b: number) => (a < b ? -1 : a > b ? 1 : 0);
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const cmpBool = (a: boolean, b: boolean) => cmpNum(Number(a), Number(b));

function chain<T>(...compares: Compare<T>[]): Compare<T> {
  return (a, b) => {
    for (const compare of compares) {
      const c = compare(a, b);
      if (c !== 0) return c;
    }
    return 0;
  };
}

const byCanonical = <T>(a: T, b: T) => cmpStr(canonicalJson(a), canonicalJson(b));

/** Decks: a deletion always wins (there is no way to bring a deck back), then the latest edit. */
const compareDecks: Compare<Deck> = chain(
  (a, b) => cmpBool(isDeleted(a), isDeleted(b)),
  (a, b) => cmpNum(a.updatedAt, b.updatedAt),
  byCanonical,
);

/** A row without `deletedAt`: what was written, apart from whether it is deleted. */
function contentOf<T extends EntityBase>(row: T): Omit<T, 'deletedAt'> {
  const { deletedAt, ...rest } = row;
  return rest;
}

/**
 * Words: the latest edit wins (deleting and restoring are edits). On the same `updatedAt` the
 * content decides, and a deletion wins only between versions with the same content. Comparing
 * the deletion before the content would not be associative: normalization deletes a duplicate
 * without changing its `updatedAt`, and that derived deletion would then beat a concurrent edit
 * of the same word that it had never seen (found by the property tests).
 */
const compareWords: Compare<Word> = chain(
  (a, b) => cmpNum(a.updatedAt, b.updatedAt),
  (a, b) => byCanonical(contentOf(a), contentOf(b)),
  (a, b) => cmpBool(isDeleted(a), isDeleted(b)),
  byCanonical,
);

/**
 * The fields of a card the FSRS order looks at: everything but `createdAt`, `updatedAt` and
 * `deletedAt`, which are joined on their own (min, max, derived). Comparing a field the join
 * rewrites would make the order of a joined card differ from its versions' (not associative).
 */
function schedulingPart(card: Card): Omit<Card, 'createdAt' | 'updatedAt' | 'deletedAt'> {
  const { createdAt, updatedAt, deletedAt, ...rest } = card;
  return rest;
}

/** Cards: the latest review wins (never reviewed = −∞). `updatedAt`/`deletedAt` play no part. */
const compareCardsFsrs: Compare<Card> = chain(
  (a, b) => cmpNum(a.lastReviewAt ?? -Infinity, b.lastReviewAt ?? -Infinity),
  (a, b) => cmpNum(a.reps, b.reps),
  (a, b) => cmpNum(a.lapses, b.lapses),
  (a, b) => byCanonical(schedulingPart(a), schedulingPart(b)),
);

const compareLogs: Compare<ReviewLog> = byCanonical;

/** Removes `deletedAt` (if any) without touching anything else. */
function active<T extends EntityBase>(row: T): T {
  if (row.deletedAt === undefined) return row;
  const { deletedAt, ...rest } = row;
  return rest as T;
}

/** Marks a row deleted by normalization: `deletedAt = updatedAt`, so a later merge derives the same. */
function derivedDeleted<T extends EntityBase>(row: T): T {
  return row.deletedAt === undefined ? { ...row, deletedAt: row.updatedAt } : row;
}

function joinById<T extends EntityBase>(
  local: readonly T[],
  incoming: readonly T[],
  pick: (a: T, b: T) => T,
): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of [...local, ...incoming]) {
    const seen = out.get(row.id);
    out.set(row.id, seen === undefined ? row : pick(seen, row));
  }
  return out;
}

const maxBy =
  <T>(compare: Compare<T>) =>
  (a: T, b: T): T =>
    compare(a, b) >= 0 ? a : b;

function joinCards(a: Card, b: Card): Card {
  const winner = maxBy(compareCardsFsrs)(a, b);
  // Product of two semilattices: FSRS part by the order above, updatedAt by max, createdAt by min.
  return {
    ...active(winner),
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
  };
}

const wordGroupKey = (w: Word) => `${w.deckId}\u0000${w.hanzi}`;

function byId<T extends EntityBase>(a: T, b: T): number {
  return cmpStr(a.id, b.id);
}

function groupBy<T>(rows: Iterable<T>, key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

const compareCardsInGroup: Compare<Card> = chain(compareCardsFsrs, byId);

const compareDuplicateWords: Compare<Word> = chain(
  (a, b) => cmpNum(a.updatedAt, b.updatedAt),
  byId,
);

/**
 * The copy that survives among words with the same deck + hanzi: greatest (updatedAt, id),
 * whatever its deletion state. Restoring a deleted word uses the same choice (words.add), so the
 * restored copy is the one a merge keeps. Undefined for an empty group.
 */
export function duplicateWordWinner<T extends Word>(group: readonly T[]): T | undefined {
  return group.reduce<T | undefined>(
    (best, word) => (best === undefined || compareDuplicateWords(word, best) > 0 ? word : best),
    undefined,
  );
}

/**
 * Ids of the cards that may be active: the winner of each word + kind group (latest review, then
 * reps, lapses, scheduling fields, id). The merge and the restore of a word use the same choice,
 * so restoring a word never brings back a duplicate a merge deactivated.
 */
export function cardGroupWinners(cards: readonly Card[]): Set<string> {
  const winners = new Set<string>();
  for (const group of groupBy(cards, cardGroupKey).values()) {
    winners.add(group.reduce(maxBy(compareCardsInGroup)).id);
  }
  return winners;
}

/** A word a merge would make inactive (see MergeDiagnostics). */
export interface HiddenWord {
  readonly id: string;
  readonly hanzi: string;
}

const byHanzi = (a: HiddenWord, b: HiddenWord) => cmpStr(a.hanzi, b.hanzi) || cmpStr(a.id, b.id);

export interface MergeDiagnostics {
  /** Words active after the join that a deleted deck deletes. */
  readonly cascadeDeletedWords: number;
  /** Groups of different words with the same deck + hanzi. */
  readonly duplicateWordGroups: number;
  /** Groups of different cards for the same word + kind. */
  readonly duplicateCardGroups: number;
  /**
   * Cards (same id on both sides) reviewed on both sides since they last synced: each side has a
   * log of the card the other lacks. The merged card keeps the state of the latest review, so the
   * other side's progress on it is replaced (its logs are kept).
   */
  readonly cardsReviewedOnBoth: number;
  /**
   * Hanzi of words that were active on some side, have reviews, and lose to a duplicate (same deck
   * + hanzi) that was changed more recently: the studied copy and its progress become inactive.
   * Sorted; a word already resolved by an earlier merge (inactive on both sides) is not listed.
   */
  readonly studiedWordsDeactivated: readonly HiddenWord[];
  /**
   * Hanzi of words that were active on some side and lose to a more recently changed duplicate
   * that is deleted: the word disappears from both devices. Sorted; disjoint from the list above.
   */
  readonly wordsHiddenByDeletedCopy: readonly HiddenWord[];
}

export interface MergeResult {
  readonly data: SyncData;
  readonly diagnostics: MergeDiagnostics;
}

/** Cards present on both sides that each side reviewed without the other knowing. */
function countReviewedOnBoth(a: SyncData, b: SyncData): number {
  const reviewedOnlyIn = (side: SyncData, other: SyncData) => {
    const otherLogs = new Set(other.reviewLogs.map((l) => l.id));
    return new Set(side.reviewLogs.filter((l) => !otherLogs.has(l.id)).map((l) => l.cardId));
  };
  const onlyA = reviewedOnlyIn(a, b);
  const onlyB = reviewedOnlyIn(b, a);
  const inB = new Set(b.cards.map((c) => c.id));
  return a.cards.filter((c) => inB.has(c.id) && onlyA.has(c.id) && onlyB.has(c.id)).length;
}

/**
 * Ids of review logs present on both sides with different content. Logs are append-only and never
 * rewritten, so such data cannot be merged: the backup is rejected as damaged (SPEC §5). Sorted;
 * the same whichever side is local.
 */
export function conflictingLogIds(a: SyncData, b: SyncData): string[] {
  const byId = new Map(a.reviewLogs.map((l) => [l.id, l]));
  return b.reviewLogs
    .filter((l) => {
      const other = byId.get(l.id);
      return other !== undefined && other !== l && canonicalJson(other) !== canonicalJson(l);
    })
    .map((l) => l.id)
    .sort();
}

/**
 * Merges two data sets. Each input must be referentially valid (validated backup or the db), and
 * they must not have conflicting review logs (check conflictingLogIds first).
 */
export function mergeData(local: SyncData, incoming: SyncData): MergeResult {
  // Phase 1: join by id.
  const decks = joinById(local.decks, incoming.decks, maxBy(compareDecks));
  const joinedWords = joinById(local.words, incoming.words, maxBy(compareWords));
  const joinedCards = joinById(local.cards, incoming.cards, joinCards);
  // Same id on both sides means the same append-only log (callers reject conflicting content
  // first, see conflictingLogIds); the max keeps the join well-defined either way.
  const logs = joinById(local.reviewLogs, incoming.reviewLogs, maxBy(compareLogs));

  // Phase 2a: deck cascade.
  let cascadeDeletedWords = 0;
  const words = new Map<string, Word>();
  for (const word of joinedWords.values()) {
    const deck = decks.get(word.deckId);
    if (!isDeleted(word) && deck !== undefined && isDeleted(deck)) {
      cascadeDeletedWords++;
      words.set(word.id, derivedDeleted(word));
    } else {
      words.set(word.id, word);
    }
  }

  // Phase 2b: duplicate words. Winner: greatest (updatedAt, id), whatever its deletion state.
  const activeWordOnASide = new Set(
    [...local.words, ...incoming.words].filter((w) => !isDeleted(w)).map((w) => w.id),
  );
  const cardWord = new Map([...joinedCards.values()].map((c) => [c.id, c.wordId]));
  const reviewedWords = new Set(
    [...logs.values()].flatMap((l) => {
      const wordId = cardWord.get(l.cardId);
      return wordId === undefined ? [] : [wordId];
    }),
  );
  const studiedWordsDeactivated: HiddenWord[] = [];
  const wordsHiddenByDeletedCopy: HiddenWord[] = [];
  let duplicateWordGroups = 0;
  for (const group of groupBy(words.values(), wordGroupKey).values()) {
    if (group.length < 2) continue;
    const winner = duplicateWordWinner(group);
    if (winner === undefined) continue;
    if (group.filter((w) => !isDeleted(w)).length > 1) duplicateWordGroups++;
    for (const word of group) {
      if (word === winner) continue;
      // A deleted deck deletes the whole group anyway (reported as cascadeDeletedWords).
      const deck = decks.get(word.deckId);
      if (activeWordOnASide.has(word.id) && !(deck !== undefined && isDeleted(deck))) {
        const hidden = { id: word.id, hanzi: word.hanzi };
        if (isDeleted(winner)) wordsHiddenByDeletedCopy.push(hidden);
        else if (reviewedWords.has(word.id)) studiedWordsDeactivated.push(hidden);
      }
      words.set(word.id, derivedDeleted(word));
    }
  }

  // Phase 2c: card activity is derived from its word and its group.
  // A duplicate is "found" when two of its cards are active on some side; a loser that both sides
  // already store as deleted (from an earlier merge) is not reported again.
  const activeOnASide = new Set(
    [...local.cards, ...incoming.cards].filter((c) => !isDeleted(c)).map((c) => c.id),
  );
  let duplicateCardGroups = 0;
  const cards = new Map<string, Card>();
  for (const group of groupBy(joinedCards.values(), cardGroupKey).values()) {
    const winner = group.reduce(maxBy(compareCardsInGroup));
    if (group.filter((c) => activeOnASide.has(c.id)).length > 1) duplicateCardGroups++;
    for (const card of group) {
      const word = words.get(card.wordId);
      const isActive = card === winner && word !== undefined && !isDeleted(word);
      cards.set(card.id, isActive ? active(card) : derivedDeleted(active(card)));
    }
  }

  return {
    data: {
      decks: [...decks.values()].sort(byId),
      words: [...words.values()].sort(byId),
      cards: [...cards.values()].sort(byId),
      reviewLogs: [...logs.values()].sort(byId),
    },
    diagnostics: {
      cascadeDeletedWords,
      duplicateWordGroups,
      duplicateCardGroups,
      cardsReviewedOnBoth: countReviewedOnBoth(local, incoming),
      studiedWordsDeactivated: studiedWordsDeactivated.sort(byHanzi),
      wordsHiddenByDeletedCopy: wordsHiddenByDeletedCopy.sort(byHanzi),
    },
  };
}

export interface TableChanges {
  /** New ids. */
  readonly added: number;
  /** Active before and after, with different content. */
  readonly updated: number;
  /** Deleted before, active after. */
  readonly restored: number;
  /** Active before, deleted after. */
  readonly deleted: number;
  readonly unchanged: number;
}

export interface MergePlan {
  readonly merged: SyncData;
  /** Rows to write: new or different from `local`. */
  readonly writes: SyncData;
  readonly changes: {
    readonly decks: TableChanges;
    readonly words: TableChanges;
    readonly cards: TableChanges;
    /** New review logs (logs are never changed). */
    readonly reviewLogsAdded: number;
  };
  readonly diagnostics: MergeDiagnostics;
}

function diffTable<T extends EntityBase>(
  local: readonly T[],
  merged: readonly T[],
): { changes: TableChanges; writes: T[] } {
  const before = new Map(local.map((r) => [r.id, r]));
  const counts = { added: 0, updated: 0, restored: 0, deleted: 0, unchanged: 0 };
  const writes: T[] = [];
  for (const row of merged) {
    const old = before.get(row.id);
    if (old === undefined) {
      counts.added++;
      writes.push(row);
      continue;
    }
    if (old === row || canonicalJson(old) === canonicalJson(row)) {
      counts.unchanged++;
      continue;
    }
    writes.push(row);
    if (isDeleted(old) && !isDeleted(row)) counts.restored++;
    else if (!isDeleted(old) && isDeleted(row)) counts.deleted++;
    else if (!isDeleted(row)) counts.updated++;
    // Both deleted: a hidden row changed; written, but nothing the user would see.
    else counts.unchanged++;
  }
  return { changes: counts, writes };
}

/** What merging `incoming` into `local` changes, and the rows to write. */
export function planMerge(local: SyncData, incoming: SyncData): MergePlan {
  const { data: merged, diagnostics } = mergeData(local, incoming);
  const decks = diffTable(local.decks, merged.decks);
  const words = diffTable(local.words, merged.words);
  const cards = diffTable(local.cards, merged.cards);
  const logs = diffTable(local.reviewLogs, merged.reviewLogs);
  return {
    merged,
    writes: {
      decks: decks.writes,
      words: words.writes,
      cards: cards.writes,
      reviewLogs: logs.writes,
    },
    changes: {
      decks: decks.changes,
      words: words.changes,
      cards: cards.changes,
      reviewLogsAdded: logs.changes.added,
    },
    diagnostics,
  };
}

/**
 * What the data looked like right after a merge, compactly: `updatedAt` per id (every change made
 * by the app bumps it) and the ids of the append-only review logs. Undo compares against it.
 */
export interface DataFingerprint {
  readonly decks: readonly (readonly [string, number])[];
  readonly words: readonly (readonly [string, number])[];
  readonly cards: readonly (readonly [string, number])[];
  readonly reviewLogs: readonly string[];
}

export function fingerprint(data: SyncData): DataFingerprint {
  const pairs = (rows: readonly EntityBase[]) => rows.map((r) => [r.id, r.updatedAt] as const);
  return {
    decks: pairs(data.decks),
    words: pairs(data.words),
    cards: pairs(data.cards),
    reviewLogs: data.reviewLogs.map((l) => l.id),
  };
}

export interface ChangesSince {
  /** Rows added or changed (decks, words, cards) and review logs added since the fingerprint. */
  readonly decks: number;
  readonly words: number;
  readonly cards: number;
  readonly reviews: number;
}

/** What changed in `current` since `before` was taken (what undoing the merge would discard). */
export function changesSince(before: DataFingerprint, current: SyncData): ChangesSince {
  const changed = (
    pairs: readonly (readonly [string, number])[],
    rows: readonly EntityBase[],
  ): number => {
    const known = new Map(pairs);
    return rows.filter((r) => known.get(r.id) !== r.updatedAt).length;
  };
  const logs = new Set(before.reviewLogs);
  return {
    decks: changed(before.decks, current.decks),
    words: changed(before.words, current.words),
    cards: changed(before.cards, current.cards),
    reviews: current.reviewLogs.filter((l) => !logs.has(l.id)).length,
  };
}

/** A row more than this far ahead of the clock would win every later merge. */
export const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

/** Rows whose `updatedAt` is more than 24 h after `now`. */
export function countFutureRows(data: SyncData, now: number): number {
  const limit = now + FUTURE_TOLERANCE_MS;
  return [data.decks, data.words, data.cards, data.reviewLogs].reduce(
    (n, rows: readonly EntityBase[]) => n + rows.filter((r) => r.updatedAt > limit).length,
    0,
  );
}
