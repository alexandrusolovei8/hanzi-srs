import { createCard, type CardKind } from '../../domain/card.ts';
import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import type { HanziDb } from '../database.ts';

/** Card kinds generated automatically. Production cards join in M5 (they need Hanzi Writer). */
export const GENERATED_CARD_KINDS: readonly CardKind[] = ['recognition'];

/**
 * Creates the missing cards of every active word (SPEC §5, decision D6: words imported before M4
 * have none). Idempotent: a word that already has a card of that kind — even a soft-deleted one,
 * which comes back when the word is restored — gets no new card. Deleted words are skipped.
 *
 * Runs inside the caller's transaction when there is one (it must include words + cards),
 * otherwise in its own. Returns how many cards were created.
 */
export async function generateMissingCards(
  db: HanziDb,
  deps: EntityDeps,
  kinds: readonly CardKind[] = GENERATED_CARD_KINDS,
): Promise<number> {
  return db.transaction('rw', [db.words, db.cards], async () => {
    const words = (await db.words.toArray()).filter((w) => !isDeleted(w));
    const existing = new Set((await db.cards.toArray()).map((c) => `${c.wordId}\u0000${c.kind}`));
    const created = words.flatMap((w) =>
      kinds
        .filter((kind) => !existing.has(`${w.id}\u0000${kind}`))
        .map((kind) => createCard(deps, w.id, kind)),
    );
    await db.cards.bulkAdd(created);
    return created.length;
  });
}
