import type { CardKind } from '../../domain/card.ts';
import type { Deck } from '../../domain/deck.ts';
import { isDeleted } from '../../domain/entity.ts';
import type { HanziDb } from '../database.ts';
import type { ReviewItem } from './review.ts';
import { readTopic } from './topic.ts';

export interface PracticeDeck {
  /** The deck practice is limited to; undefined for "All decks". */
  readonly topic: Deck | undefined;
  /** Every practisable card of the topic with its word, in no particular order. */
  readonly items: readonly ReviewItem[];
}

/**
 * Free practice reads cards and never writes: no FSRS update, no ReviewLog, no daily limit (the
 * session lives in the screen's memory). Everything runs in one read-only transaction.
 */
export function createPracticeRepository(db: HanziDb) {
  return {
    /** All active cards of the given kind in the current topic, New cards included. */
    async load(kind: CardKind = 'recognition'): Promise<PracticeDeck> {
      return db.transaction('r', [db.decks, db.meta, db.words, db.cards], async () => {
        const topic = await readTopic(db, { clearStale: false });
        const [words, cards] = await Promise.all([
          db.words
            .filter((w) => !isDeleted(w) && (topic === undefined || w.deckId === topic.id))
            .toArray(),
          db.cards.filter((c) => !isDeleted(c) && c.kind === kind).toArray(),
        ]);
        const wordById = new Map(words.map((w) => [w.id, w]));
        const items = cards.flatMap((card) => {
          const word = wordById.get(card.wordId);
          return word ? [{ card, word }] : [];
        });
        return { topic, items };
      });
    },
  };
}

export type PracticeRepository = ReturnType<typeof createPracticeRepository>;
