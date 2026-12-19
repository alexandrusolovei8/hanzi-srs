import type { Deck } from '../domain/deck.ts';

/** The topic as one line: the selected decks' names, or "All decks" when none is selected. */
export function topicLabel(topic: readonly Deck[]): string {
  return topic.length === 0 ? 'All decks' : topic.map((d) => d.name).join(', ');
}
