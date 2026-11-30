import type { Deck } from '../../domain/deck.ts';
import { isDeleted } from '../../domain/entity.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { HanziDb } from '../database.ts';
import type { RepoError } from './errors.ts';
import { createMetaRepository } from './meta.ts';

/**
 * The selected topic, resolved against the decks: a deck that no longer exists (deleted, or gone
 * after restoring a backup) reads as "All decks" (undefined). With `clearStale` the stale
 * selection is also removed, so a deck that comes back later (e.g. restoring an older backup)
 * does not silently become the topic again. Must run inside a transaction over decks + meta
 * (read-write when clearing), or opens its own.
 */
export async function readTopic(
  db: HanziDb,
  { clearStale }: { readonly clearStale: boolean },
): Promise<Deck | undefined> {
  const meta = createMetaRepository(db);
  const stored = await meta.get('topic');
  if (!stored) return undefined;
  const deck = await db.decks.get(stored.deckId);
  if (deck && !isDeleted(deck)) return deck;
  if (clearStale) await meta.remove('topic');
  return undefined;
}

/** Device-local topic selection (SPEC §3: a topic is a deck). Not part of backups. */
export function createTopicRepository(db: HanziDb) {
  const meta = createMetaRepository(db);

  return {
    /** The selected deck, or undefined for "All decks" (also when the deck no longer exists). */
    get(): Promise<Deck | undefined> {
      return db.transaction('rw', [db.decks, db.meta], () => readTopic(db, { clearStale: true }));
    },

    /** Selects a deck, or "All decks" with undefined. Fails with not-found for a missing deck. */
    async set(deckId: string | undefined): Promise<Result<void, RepoError>> {
      return db.transaction('rw', [db.decks, db.meta], async () => {
        if (deckId === undefined) {
          await meta.remove('topic');
          return ok(undefined);
        }
        const deck = await db.decks.get(deckId);
        if (!deck || isDeleted(deck)) return err({ kind: 'not-found', id: deckId });
        await meta.set('topic', { deckId });
        return ok(undefined);
      });
    },
  };
}

export type TopicRepository = ReturnType<typeof createTopicRepository>;
