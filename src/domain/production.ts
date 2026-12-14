// Production (writing) cards: pinyin + meaning → write the hanzi by hand, then self-assess.
// Which words get one, and which cards may enter today's queue. Pure.
import { cardGroupKey, CardState, type Card, type CardLookup, type ReviewLog } from './card.ts';
import type { StudyDay } from './day.ts';
import type { Word } from './word.ts';

/** Longest word (in characters) worth writing by hand on a phone. */
export const MAX_DRAWABLE_LENGTH = 4;

/** Words with these tags are never written by hand (compared case-insensitively). */
export const NOT_DRAWABLE_TAGS: readonly string[] = ['sentence', 'morpheme'];

const HAN = /^\p{Script=Han}$/u;

/**
 * True if the word gets a production card: 1–4 characters, all Han, and none of the excluded tags.
 * Characters are code points, so astral (Extension B+) hanzi count as one. Code points (not
 * grapheme clusters) are right here: every Han character is one code point, and anything else —
 * a combining mark, an emoji part — fails the Han test, so the word is simply not drawable.
 */
export function isDrawable(word: Pick<Word, 'hanzi' | 'tags'>): boolean {
  const chars = Array.from(word.hanzi);
  if (chars.length === 0 || chars.length > MAX_DRAWABLE_LENGTH) return false;
  if (!chars.every((c) => HAN.test(c))) return false;
  return !word.tags.some((t) => NOT_DRAWABLE_TAGS.includes(t.toLowerCase()));
}

/**
 * True if the word's production card may be shown: still drawable (tags or hanzi may have changed
 * since the card was generated) and it has a meaning — with pinyin alone, homophones make the
 * prompt ambiguous.
 */
export function canProduce(word: Pick<Word, 'hanzi' | 'tags' | 'meaning'>): boolean {
  return isDrawable(word) && word.meaning.trim() !== '';
}

export interface EligibleOptions {
  /**
   * Hold a production card back until the word's recognition card has left New (default true).
   * The review queue keeps this order (you write a word only after you have seen it, and new
   * words don't cost two new cards on the same day); free practice turns it off, because it saves
   * nothing and the user may want to practise writing on its own.
   */
  readonly requireRecognitionSeen?: boolean;
}

/**
 * The cards that may be studied at all: every recognition card, and a production card only when
 * its word can be produced (canProduce) and — unless `requireRecognitionSeen` is false — the
 * word's recognition card has left New. `cards` must include the recognition cards of the same
 * words when that check is on.
 */
export function eligibleCards(
  cards: readonly Card[],
  wordById: ReadonlyMap<string, Word>,
  { requireRecognitionSeen = true }: EligibleOptions = {},
): Card[] {
  const recognitionSeen = new Set(
    cards.filter((c) => c.kind === 'recognition' && c.state !== CardState.New).map((c) => c.wordId),
  );
  return cards.filter((card) => {
    if (card.kind !== 'production') return true;
    const word = wordById.get(card.wordId);
    return (
      word !== undefined &&
      canProduce(word) &&
      (!requireRecognitionSeen || recognitionSeen.has(card.wordId))
    );
  });
}

export interface QueueCandidatesInput {
  /** Active cards whose word is active. */
  readonly cards: readonly Card[];
  readonly wordById: ReadonlyMap<string, Word>;
  /** ReviewLogs of the study day (others are ignored). */
  readonly logs: readonly ReviewLog[];
  readonly day: StudyDay;
  /**
   * The cards the logs belong to, inactive ones included (a merged duplicate keeps its logs).
   * Defaults to `cards`.
   */
  readonly lookup?: CardLookup;
}

/**
 * The cards allowed in today's queue (before buildQueue applies due dates and the new-card limit):
 * the eligible cards (see eligibleCards), minus siblings. Siblings (cards of the same word) don't
 * both appear in one study day: once a card of the word was shown today — any review in the study
 * day, relearning included — the other cards of that word wait until tomorrow. Never held: a
 * card that was itself shown today, and a card in learning steps (Learning/Relearning) — a step
 * that crosses the day cutoff must not wait a whole day because its sibling went first.
 */
export function queueCandidates(input: QueueCandidatesInput): Card[] {
  const { cards, wordById, logs, day } = input;
  const lookup: CardLookup = input.lookup ?? new Map(cards.map((c) => [c.id, c]));

  // Grouped by word + kind (cardGroupKey), not by card id: a log of a merged duplicate counts as
  // a log of the active card of the same word and kind.
  const shownToday = new Set<string>();
  /** wordId → group keys of its cards shown today. */
  const shownByWord = new Map<string, Set<string>>();
  for (const log of logs) {
    if (log.reviewedAt < day.start || log.reviewedAt >= day.end) continue;
    const ref = lookup.get(log.cardId);
    if (!ref) continue;
    const key = cardGroupKey(ref);
    shownToday.add(key);
    const keys = shownByWord.get(ref.wordId) ?? new Set<string>();
    keys.add(key);
    shownByWord.set(ref.wordId, keys);
  }

  return eligibleCards(cards, wordById).filter((card) => {
    const key = cardGroupKey(card);
    const shown = shownByWord.get(card.wordId);
    const siblingShown = shown !== undefined && [...shown].some((k) => k !== key);
    const inSteps = card.state === CardState.Learning || card.state === CardState.Relearning;
    return !siblingShown || shownToday.has(key) || inSteps;
  });
}
