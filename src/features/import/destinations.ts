import { DECK_NAME_MAX_LENGTH, type Deck } from '../../domain/deck.ts';
import { normalizeText } from '../../domain/validation.ts';
import type { DeckTarget } from '../../db/repositories/index.ts';

/** Where the picked files go: all into one deck, or one deck per file. */
export type Destination =
  | { readonly kind: 'one-deck'; readonly target: DeckTarget; readonly deckLabel: string }
  | { readonly kind: 'deck-per-file' };

/** One deck and the files whose rows go into it. */
export interface DeckGroup {
  readonly target: DeckTarget;
  readonly deckLabel: string;
  readonly fileNames: readonly string[];
}

/** Used when a file name has nothing left once the extension is removed (e.g. ".csv"). */
export const FALLBACK_DECK_NAME = 'Imported words';

/**
 * Deck name for a file: its name without the extension (and without the " (2)" suffix added to
 * repeated names), cut to the deck name limit.
 */
export function deckNameForFile(fileName: string): string {
  const base = normalizeText(fileName.replace(/ \(\d+\)$/u, '').replace(/\.[^.]+$/u, ''));
  return base === '' ? FALLBACK_DECK_NAME : base.slice(0, DECK_NAME_MAX_LENGTH).trim();
}

function sameName(a: string, b: string): boolean {
  return normalizeText(a).toLocaleLowerCase() === normalizeText(b).toLocaleLowerCase();
}

/**
 * Pure: groups the files by deck. With one deck per file, a deck whose name matches the file
 * (ignoring case) is reused, so importing the same file again adds no duplicates; otherwise a new
 * deck named after the file is created. Files that map to the same name share one deck.
 */
export function planDeckGroups(
  destination: Destination,
  fileNames: readonly string[],
  decks: readonly Pick<Deck, 'id' | 'name'>[],
): DeckGroup[] {
  if (destination.kind === 'one-deck') {
    return [{ target: destination.target, deckLabel: destination.deckLabel, fileNames }];
  }
  const groups: { target: DeckTarget; deckLabel: string; fileNames: string[] }[] = [];
  for (const fileName of fileNames) {
    const name = deckNameForFile(fileName);
    const group = groups.find((g) => sameName(g.deckLabel, name));
    if (group) {
      group.fileNames.push(fileName);
      continue;
    }
    const deck = decks.find((d) => sameName(d.name, name));
    groups.push(
      deck
        ? {
            target: { kind: 'existing', deckId: deck.id },
            deckLabel: deck.name,
            fileNames: [fileName],
          }
        : { target: { kind: 'new', name }, deckLabel: name, fileNames: [fileName] },
    );
  }
  return groups;
}
