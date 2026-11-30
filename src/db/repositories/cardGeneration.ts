import { createCard, type CardKind } from '../../domain/card.ts';
import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import { isDrawable } from '../../domain/production.ts';
import type { Word } from '../../domain/word.ts';
import type { HanziDb } from '../database.ts';

/** Card kinds generated automatically: every word gets recognition, drawable words production. */
export const GENERATED_CARD_KINDS: readonly CardKind[] = ['recognition', 'production'];

/** Whether a word should have a card of this kind (production only for drawable words). */
export function wantsCard(word: Word, kind: CardKind): boolean {
  return kind === 'recognition' || isDrawable(word);
}

/**
 * Creates the missing cards of every active word (SPEC §5, decision D6: words imported before M4
 * have none; words from before M5 have no production card). Production cards only for drawable
 * words (domain/production.ts); a word that stops being drawable keeps its card, which the queue
 * then skips. Idempotent: a word that already has a card of that kind — even a soft-deleted one,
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
        .filter((kind) => wantsCard(w, kind) && !existing.has(`${w.id}\u0000${kind}`))
        .map((kind) => createCard(deps, w.id, kind)),
    );
    await db.cards.bulkAdd(created);
    return created.length;
  });
}
