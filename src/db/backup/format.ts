import type { Card, ReviewLog } from '../../domain/card.ts';
import type { Deck } from '../../domain/deck.ts';
import type { Word } from '../../domain/word.ts';

/**
 * Version of the backup JSON format (independent of the IndexedDB schema version).
 * Bump it only together with a migration in `migrations.ts`.
 */
export const BACKUP_SCHEMA_VERSION = 1;

/** Backup file contents. Characters are not included: they are derived and rebuilt on import. */
export interface Backup {
  readonly schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  readonly exportedAt: number;
  readonly decks: readonly Deck[];
  readonly words: readonly Word[];
  readonly cards: readonly Card[];
  readonly reviewLogs: readonly ReviewLog[];
}

export interface BackupIssue {
  /** JSON path of the offending value, e.g. `words[3].hanzi`. */
  readonly path: string;
  readonly message: string;
}

/** Upper bound for a backup file read from disk (untrusted input). ~100k review logs fit in 50 MB. */
export const BACKUP_MAX_FILE_BYTES = 50 * 1024 * 1024;

export type BackupError =
  | { readonly kind: 'file-too-large'; readonly bytes: number; readonly maxBytes: number }
  /** The browser could not read the file (e.g. an iCloud file that is not downloaded yet). */
  | { readonly kind: 'read-failed' }
  | { readonly kind: 'not-utf8' }
  | { readonly kind: 'invalid-json'; readonly message: string }
  | { readonly kind: 'unsupported-version'; readonly found: unknown; readonly supported: number }
  | { readonly kind: 'invalid'; readonly issues: readonly BackupIssue[] }
  | { readonly kind: 'write-failed'; readonly message: string }
  /** The device ran out of storage (e.g. for the pre-merge snapshot). Nothing was written. */
  | { readonly kind: 'storage-full' }
  /** "Undo merge" without a pre-merge snapshot (already undone, or replaced by a restore). */
  | { readonly kind: 'no-snapshot' }
  /**
   * The data on this device would not pass backup validation, so its pre-merge copy could not be
   * restored by "Undo merge". Merging needs an explicit confirmation (`withoutUndo`).
   */
  | { readonly kind: 'undo-unavailable' }
  /**
   * Review logs in the file have the same id as logs on this device but other content (damaged or
   * hand-edited file). Logs are append-only and never rewritten, so nothing is merged.
   */
  | { readonly kind: 'log-conflict'; readonly logIds: readonly string[] }
  /**
   * The merge, recomputed from the current data, would hide or deactivate words the user did not
   * accept in the preview (the data changed in between, e.g. in another tab). Nothing was written.
   */
  | { readonly kind: 'unconfirmed-hiding'; readonly hanzi: readonly string[] };
