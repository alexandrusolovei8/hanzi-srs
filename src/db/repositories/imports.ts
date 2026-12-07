import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import { candidateChanges, type ImportCandidate } from '../../domain/importCandidate.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import { normalizeText } from '../../domain/validation.ts';
import type { Word } from '../../domain/word.ts';
import type { HanziDb } from '../database.ts';
import { generateMissingCards } from './cardGeneration.ts';
import { createCharacterRepository } from './characters.ts';
import { createDeckRepository } from './decks.ts';
import type { RepoError } from './errors.ts';
import { createWordRepository } from './words.ts';

/** Import into an existing deck, or create the deck as part of the same transaction. */
export type DeckTarget =
  | { readonly kind: 'existing'; readonly deckId: string }
  | { readonly kind: 'new'; readonly name: string };

/** The rows for one deck. */
export interface ImportGroup {
  readonly target: DeckTarget;
  readonly candidates: readonly ImportCandidate[];
}

export interface CommitOptions {
  /** Update saved words whose pinyin/meaning/tags differ in the file (bumps `updatedAt`). */
  readonly updateChanged: boolean;
}

export interface CommitSummary {
  readonly deckId: string;
  readonly added: number;
  readonly restored: number;
  readonly updated: number;
  /** Already saved: identical, or changed but `updateChanged` was off. */
  readonly skipped: number;
}

/** Thrown inside the transaction to roll it back; carries the Result error out. */
class AbortImport extends Error {
  readonly repoError: RepoError;
  constructor(repoError: RepoError) {
    super('import aborted');
    this.repoError = repoError;
  }
}

function unwrapOrAbort<T>(result: Result<T, RepoError>): T {
  if (!result.ok) throw new AbortImport(result.error);
  return result.value;
}

export function createImportRepository(db: HanziDb, deps: EntityDeps) {
  const decks = createDeckRepository(db, deps);
  const words = createWordRepository(db, deps);
  const characters = createCharacterRepository(db);

  async function writeGroup(
    { target, candidates }: ImportGroup,
    options: CommitOptions,
  ): Promise<CommitSummary> {
    const deckId =
      target.kind === 'new' ? unwrapOrAbort(await decks.create(target.name)).id : target.deckId;
    let added = 0;
    let restored = 0;
    let updated = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      const existing = (
        await db.words
          .where('[deckId+hanzi]')
          .equals([deckId, normalizeText(candidate.hanzi)])
          .toArray()
      ).find((w) => !isDeleted(w));

      if (existing) {
        const changes = candidateChanges(existing, candidate);
        if (options.updateChanged && Object.keys(changes).length > 0) {
          unwrapOrAbort(await words.update(existing.id, changes));
          updated++;
        } else {
          skipped++;
        }
        continue;
      }

      const result = unwrapOrAbort(
        await words.add({
          deckId,
          hanzi: candidate.hanzi,
          pinyin: candidate.pinyin,
          meaning: candidate.meaning,
          meaningSource: 'user',
          tags: candidate.tags,
        }),
      );
      if (result.restored) restored++;
      else added++;
    }
    return { deckId, added, restored, updated, skipped };
  }

  async function commitGroups(
    groups: readonly ImportGroup[],
    options: CommitOptions,
  ): Promise<Result<CommitSummary[], RepoError>> {
    try {
      const summaries = await db.transaction(
        'rw',
        [db.decks, db.words, db.cards, db.characters],
        async () => {
          const written: CommitSummary[] = [];
          for (const group of groups) written.push(await writeGroup(group, options));
          await characters.rebuild();
          // New words get their cards in the same transaction (restored words keep theirs).
          await generateMissingCards(db, deps);
          return written;
        },
      );
      return ok(summaries);
    } catch (error) {
      if (error instanceof AbortImport) return err(error.repoError);
      throw error;
    }
  }

  return {
    /** Data the preview needs to classify rows against a deck. */
    async previewContext(deckId: string): Promise<{ existing: Word[]; deletedHanzi: Set<string> }> {
      const all = await db.words.where('deckId').equals(deckId).toArray();
      return {
        existing: all.filter((w) => !isDeleted(w)),
        deletedHanzi: new Set(all.filter(isDeleted).map((w) => w.hanzi)),
      };
    },

    /**
     * Writes the candidates in ONE transaction: all rows are written or none (e.g. a validation
     * failure halfway rolls back earlier rows and a newly created deck).
     * State is re-checked against the database here, not trusted from the preview.
     * Characters are rebuilt and missing cards generated in the same transaction.
     */
    async commit(
      target: DeckTarget,
      candidates: readonly ImportCandidate[],
      options: CommitOptions,
    ): Promise<Result<CommitSummary, RepoError>> {
      const result = await commitGroups([{ target, candidates }], options);
      if (!result.ok) return result;
      const [summary] = result.value;
      if (!summary) throw new Error('commit: no summary for the only group');
      return ok(summary);
    },

    /**
     * Like `commit`, for several decks at once (one deck per imported file): every group is
     * written in the SAME transaction, so either all decks get their rows or none does.
     * Summaries come back in the order of `groups`.
     */
    commitMany(
      groups: readonly ImportGroup[],
      options: CommitOptions,
    ): Promise<Result<CommitSummary[], RepoError>> {
      return commitGroups(groups, options);
    },
  };
}

export type ImportRepository = ReturnType<typeof createImportRepository>;
