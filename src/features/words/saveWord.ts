import type { Result } from '../../domain/result.ts';
import type { Word, WordChanges } from '../../domain/word.ts';
import type { RepoError, Repositories } from '../../db/repositories/index.ts';

export type WordsRepos = Pick<Repositories, 'decks' | 'words' | 'cards' | 'characters'>;

/**
 * Saves an edit and brings the derived data up to date: the characters table follows the hanzi,
 * and a word that became writable (a meaning was added, say) gets its writing card. The card
 * history is kept: the word keeps its id.
 */
export async function saveWord(
  repos: WordsRepos,
  id: string,
  changes: WordChanges,
): Promise<Result<Word, RepoError>> {
  const result = await repos.words.update(id, changes);
  if (result.ok) {
    await repos.characters.rebuild();
    await repos.cards.generateMissing();
  }
  return result;
}

/** What to tell the user when a change is refused. */
export function describeWordError(error: RepoError): string {
  switch (error.kind) {
    case 'validation':
      return `${error.errors.map((e) => e.message).join('. ')}.`;
    case 'duplicate':
      return 'This deck already has a word with these characters.';
    case 'not-found':
      return 'This no longer exists. The list has been refreshed.';
    default:
      return 'The change could not be saved on this device. Try again.';
  }
}
