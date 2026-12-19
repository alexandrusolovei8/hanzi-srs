import type { Deck } from '../../domain/deck.ts';
import { isDeleted } from '../../domain/entity.ts';
import { topicDeckIds } from '../../domain/meta.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { HanziDb } from '../database.ts';
import type { RepoError } from './errors.ts';
import { createMetaRepository } from './meta.ts';

/**
 * The selected topic, resolved against the decks: the selected decks that still exist, in the
 * order they were stored; an empty list means "All decks". Decks that no longer exist (deleted, or
 * gone after restoring a backup) are skipped, so a topic whose decks are all gone reads as "All
 * decks". With `clearStale` the stale ids are also removed from the stored selection, so a deck
 * that comes back later (e.g. restoring an older backup) does not silently rejoin the topic. Must
 * run inside a transaction over decks + meta (read-write when clearing), or opens its own.
 */
export async function readTopic(
  db: HanziDb,
  { clearStale }: { readonly clearStale: boolean },
): Promise<readonly Deck[]> {
  const meta = createMetaRepository(db);
  const stored = await meta.get('topic');
  if (!stored) return [];
  const ids = topicDeckIds(stored);
  const found = await db.decks.bulkGet([...ids]);
  const decks = found.filter((d): d is Deck => d !== undefined && !isDeleted(d));
  if (clearStale && decks.length < ids.length) {
    if (decks.length === 0) await meta.remove('topic');
    else await meta.set('topic', { deckIds: decks.map((d) => d.id) });
  }
  return decks;
}

/** True when the word's deck is in the topic (an empty topic means "All decks"). */
export function inTopic(topic: readonly Deck[], deckId: string): boolean {
  return topic.length === 0 || topic.some((d) => d.id === deckId);
}

/** Device-local topic selection (SPEC §3: a topic is one or more decks). Not part of backups. */
export function createTopicRepository(db: HanziDb) {
  const meta = createMetaRepository(db);

  return {
    /** The selected decks; empty for "All decks" (also when none of them exists any more). */
    get(): Promise<readonly Deck[]> {
      return db.transaction('rw', [db.decks, db.meta], () => readTopic(db, { clearStale: true }));
    },

    /**
     * Selects these decks; an empty list selects "All decks". Duplicates are ignored. Fails with
     * not-found (and keeps the current topic) when any of the decks is missing or deleted.
     */
    async set(deckIds: readonly string[]): Promise<Result<void, RepoError>> {
      return db.transaction('rw', [db.decks, db.meta], async () => {
        const unique = [...new Set(deckIds)];
        if (unique.length === 0) {
          await meta.remove('topic');
          return ok(undefined);
        }
        const found = await db.decks.bulkGet(unique);
        const missing = unique.find((_id, i) => {
          const deck = found[i];
          return !deck || isDeleted(deck);
        });
        if (missing !== undefined) return err({ kind: 'not-found', id: missing });
        await meta.set('topic', { deckIds: unique });
        return ok(undefined);
      });
    },
  };
}

export type TopicRepository = ReturnType<typeof createTopicRepository>;
