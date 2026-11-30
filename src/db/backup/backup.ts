import { deriveCharacters } from '../../domain/character.ts';
import type { Clock } from '../../domain/clock.ts';
import type { EntityDeps } from '../../domain/entity.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { HanziDb } from '../database.ts';
import { generateMissingCards } from '../repositories/cardGeneration.ts';
import {
  BACKUP_MAX_FILE_BYTES,
  BACKUP_SCHEMA_VERSION,
  type Backup,
  type BackupError,
} from './format.ts';
import { migrateBackup } from './migrations.ts';
import { validateBackup } from './validate.ts';

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Consistent snapshot of all user data, read in one transaction. Includes soft-deleted rows
 * (they are part of the sync-ready state). Rows are sorted by id for deterministic output.
 */
export async function exportBackup(db: HanziDb, clock: Clock): Promise<Backup> {
  return db.transaction('r', [db.decks, db.words, db.cards, db.reviewLogs], async () => ({
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: clock.now(),
    decks: (await db.decks.toArray()).sort(byId),
    words: (await db.words.toArray()).sort(byId),
    cards: (await db.cards.toArray()).sort(byId),
    reviewLogs: (await db.reviewLogs.toArray()).sort(byId),
  }));
}

/**
 * Untrusted backup file → text: size check before reading into memory, then strict UTF-8 (an
 * invalid byte rejects the file instead of being replaced). A leading BOM is removed.
 */
export async function readBackupFile(
  file: Blob,
  maxBytes: number = BACKUP_MAX_FILE_BYTES,
): Promise<Result<string, BackupError>> {
  if (file.size > maxBytes) return err({ kind: 'file-too-large', bytes: file.size, maxBytes });
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return err({ kind: 'read-failed' });
  }
  try {
    return ok(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return err({ kind: 'not-utf8' });
  }
}

export function parseBackupJson(text: string): Result<unknown, BackupError> {
  try {
    return ok(JSON.parse(text));
  } catch (e) {
    return err({ kind: 'invalid-json', message: e instanceof Error ? e.message : String(e) });
  }
}

export interface ImportSummary {
  readonly decks: number;
  readonly words: number;
  readonly cards: number;
  readonly reviewLogs: number;
  readonly characters: number;
  /** Cards created for words the backup had none for (e.g. a backup made before M4). */
  readonly generatedCards: number;
}

/** What a backup contains, shown before the user confirms a restore. Counts exclude deleted rows. */
export interface BackupPreview {
  readonly exportedAt: number;
  readonly decks: number;
  readonly words: number;
  readonly cards: number;
  readonly reviewLogs: number;
}

/** Old backups are migrated to the current format, then validated; nothing is written. */
function prepareBackup(raw: unknown): Result<Backup, BackupError> {
  const migrated = migrateBackup(raw);
  if (!migrated.ok) return migrated;
  const validated = validateBackup(migrated.value);
  if (!validated.ok) return err({ kind: 'invalid', issues: validated.error });
  return validated;
}

/** Validates a backup exactly as importBackup does and summarizes it, without writing anything. */
export function previewBackup(raw: unknown): Result<BackupPreview, BackupError> {
  const prepared = prepareBackup(raw);
  if (!prepared.ok) return prepared;
  const b = prepared.value;
  const active = (list: readonly { deletedAt?: number }[]) =>
    list.filter((e) => e.deletedAt === undefined).length;
  return ok({
    exportedAt: b.exportedAt,
    decks: active(b.decks),
    words: active(b.words),
    cards: active(b.cards),
    reviewLogs: b.reviewLogs.length,
  });
}

/**
 * Replaces ALL local data with the backup (SPEC §5: merge is deferred until sync exists).
 * Old backups are migrated to the current format, then validated, before any write; the write is a single transaction, so on any failure
 * IndexedDB rolls back and the previous data stays intact.
 * In the same transaction it clears the active review session (it refers to the replaced data) and
 * generates missing cards. Device-local meta (day settings, last export) is kept.
 */
export async function importBackup(
  db: HanziDb,
  raw: unknown,
  deps: EntityDeps,
): Promise<Result<ImportSummary, BackupError>> {
  const prepared = prepareBackup(raw);
  if (!prepared.ok) return prepared;
  const backup = prepared.value;

  try {
    return ok(
      await db.transaction(
        'rw',
        [db.decks, db.words, db.cards, db.reviewLogs, db.characters, db.meta],
        async () => {
          const strokeFlags = new Map(
            (await db.characters.toArray()).map((c) => [c.hanzi, c.inStrokeData]),
          );
          await Promise.all([
            db.decks.clear(),
            db.words.clear(),
            db.cards.clear(),
            db.reviewLogs.clear(),
            db.characters.clear(),
          ]);
          await db.decks.bulkAdd([...backup.decks]);
          await db.words.bulkAdd([...backup.words]);
          await db.cards.bulkAdd([...backup.cards]);
          await db.reviewLogs.bulkAdd([...backup.reviewLogs]);
          const characters = deriveCharacters(backup.words).map((c) => ({
            ...c,
            inStrokeData: strokeFlags.get(c.hanzi) ?? c.inStrokeData,
          }));
          await db.characters.bulkAdd(characters);
          await db.meta.delete('session');
          const generatedCards = await generateMissingCards(db, deps);
          return {
            decks: backup.decks.length,
            words: backup.words.length,
            cards: backup.cards.length,
            reviewLogs: backup.reviewLogs.length,
            characters: characters.length,
            generatedCards,
          };
        },
      ),
    );
  } catch (e) {
    return err({ kind: 'write-failed', message: e instanceof Error ? e.message : String(e) });
  }
}
