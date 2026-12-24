import type { Result } from '../../domain/result.ts';
import { DEMO_DECK_NAME, DEMO_WORDS } from '../../domain/demoDeck.ts';
import type { CommitSummary, RepoError, Repositories } from '../../db/repositories/index.ts';

export type DemoRepos = Pick<Repositories, 'decks' | 'imports'>;

/**
 * Imports the starter deck through the normal import path. Loading it again adds nothing: the
 * same deck is reused and words already saved are skipped, never overwritten.
 */
export async function loadDemoDeck(repos: DemoRepos): Promise<Result<CommitSummary, RepoError>> {
  const deck = (await repos.decks.list()).find((d) => d.name === DEMO_DECK_NAME);
  return repos.imports.commit(
    deck ? { kind: 'existing', deckId: deck.id } : { kind: 'new', name: DEMO_DECK_NAME },
    DEMO_WORDS,
    { updateChanged: false },
  );
}
