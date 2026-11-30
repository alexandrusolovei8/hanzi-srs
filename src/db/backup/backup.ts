import { deriveCharacters } from '../../domain/character.ts';
import type { Clock } from '../../domain/clock.ts';
import type { EntityDeps } from '../../domain/entity.ts';
import type { SyncData } from '../../domain/merge.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { Word } from '../../domain/word.ts';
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
export function prepareBackup(raw: unknown): Result<Backup, BackupError> {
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

/** Every table a restore, a merge or an undo writes, in one transaction. */
export function backupTables(db: HanziDb) {
  return [db.decks, db.words, db.cards, db.reviewLogs, db.characters, db.meta];
}

/** All user data, read inside the caller's transaction. */
export async function readSyncData(db: HanziDb): Promise<SyncData> {
  const [decks, words, cards, reviewLogs] = await Promise.all([
    db.decks.toArray(),
    db.words.toArray(),
    db.cards.toArray(),
    db.reviewLogs.toArray(),
  ]);
  return { decks, words, cards, reviewLogs };
}

/**
 * Rebuilds the derived `characters` table from the words, keeping the stroke-data flags already
 * known. Must run inside a transaction over words + characters.
 */
export async function rebuildCharacters(db: HanziDb, words: readonly Word[]): Promise<number> {
  const strokeFlags = new Map(
    (await db.characters.toArray()).map((c) => [c.hanzi, c.inStrokeData]),
  );
  const characters = deriveCharacters(words).map((c) => ({
    ...c,
    inStrokeData: strokeFlags.get(c.hanzi) ?? c.inStrokeData,
  }));
  await db.characters.clear();
  await db.characters.bulkAdd(characters);
  return characters.length;
}

/**
 * Replaces all user data with a validated backup. Must run inside a transaction over
 * `backupTables`. Clears the review session (it refers to the replaced data) and the pre-merge
 * snapshot (undoing a merge after a restore would bring back older data), then generates missing
 * cards. Other device-local meta (day settings, last export, topic) is kept.
 */
export async function replaceAllData(
  db: HanziDb,
  backup: Backup,
  deps: EntityDeps,
): Promise<ImportSummary> {
  await Promise.all([db.decks.clear(), db.words.clear(), db.cards.clear(), db.reviewLogs.clear()]);
  await db.decks.bulkAdd([...backup.decks]);
  await db.words.bulkAdd([...backup.words]);
  await db.cards.bulkAdd([...backup.cards]);
  await db.reviewLogs.bulkAdd([...backup.reviewLogs]);
  const characters = await rebuildCharacters(db, backup.words);
  await db.meta.bulkDelete(['session', 'preMerge']);
  const generatedCards = await generateMissingCards(db, deps);
  return {
    decks: backup.decks.length,
    words: backup.words.length,
    cards: backup.cards.length,
    reviewLogs: backup.reviewLogs.length,
    characters,
    generatedCards,
  };
}

/**
 * Whether an IndexedDB/Dexie error is (or was caused by) a full device. The quota shows up as a
 * QuotaExceededError (DOMException or Dexie's own), as the `inner` cause of a Dexie error (e.g. an
 * AbortError when the transaction fails to commit), possibly nested, or among the `failures` of a
 * BulkError. Recognized by error name only, never by message text.
 */
export function isQuotaError(e: unknown, seen: Set<unknown> = new Set()): boolean {
  if (typeof e !== 'object' || e === null || seen.has(e)) return false;
  seen.add(e);
  if ((e as { name?: unknown }).name === 'QuotaExceededError') return true;
  const { inner, failures } = e as { inner?: unknown; failures?: unknown };
  if (isQuotaError(inner, seen)) return true;
  return Array.isArray(failures) && failures.some((f) => isQuotaError(f, seen));
}

export function writeError(e: unknown): BackupError {
  if (isQuotaError(e)) return { kind: 'storage-full' };
  return { kind: 'write-failed', message: e instanceof Error ? e.message : String(e) };
}

/**
 * Replaces ALL local data with the backup (Restore; Merge is in merge.ts).
 * Old backups are migrated to the current format, then validated, before any write; the write is
 * a single transaction, so on any failure IndexedDB rolls back and the previous data stays intact.
 */
export async function importBackup(
  db: HanziDb,
  raw: unknown,
  deps: EntityDeps,
): Promise<Result<ImportSummary, BackupError>> {
  const prepared = prepareBackup(raw);
  if (!prepared.ok) return prepared;
  try {
    return ok(
      await db.transaction('rw', backupTables(db), () => replaceAllData(db, prepared.value, deps)),
    );
  } catch (e) {
    return err(writeError(e));
  }
}
