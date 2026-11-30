// Merge a backup into the device data (SPEC §5 "Merge"): same read limits, migrations and
// validation as Restore; the merge itself is the pure `planMerge` from the domain.
import type { Clock } from '../../domain/clock.ts';
import type { EntityDeps } from '../../domain/entity.ts';
import {
  changesSince,
  conflictingLogIds,
  countFutureRows,
  fingerprint,
  planMerge,
  type ChangesSince,
  type MergePlan,
  type SyncData,
} from '../../domain/merge.ts';
import type { PreMergeSnapshot } from '../../domain/meta.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { HanziDb } from '../database.ts';
import { generateMissingCards } from '../repositories/cardGeneration.ts';
import { createMetaRepository } from '../repositories/meta.ts';
import {
  backupTables,
  prepareBackup,
  readSyncData,
  rebuildCharacters,
  replaceAllData,
  writeError,
  type ImportSummary,
} from './backup.ts';
import { BACKUP_SCHEMA_VERSION, type Backup, type BackupError } from './format.ts';
import { validateBackup } from './validate.ts';

export interface MergePreview {
  readonly exportedAt: number;
  readonly changes: MergePlan['changes'];
  readonly diagnostics: MergePlan['diagnostics'];
  /** Rows with `updatedAt` more than 24 h ahead of this device's clock, per side. */
  readonly futureRows: { readonly incoming: number; readonly local: number };
  /**
   * False when the data on this device would not pass backup validation: its pre-merge copy could
   * not be restored, so "Undo merge" would not be available after merging.
   */
  readonly undoAvailable: boolean;
}

export interface MergeOptions {
  /** Merge even though the pre-merge copy would not be restorable (see `undoAvailable`). */
  readonly withoutUndo?: boolean;
  /**
   * Ids of the words the user accepted to lose in the preview (studiedWordsDeactivated and
   * wordsHiddenByDeletedCopy). If the recomputed merge would hide any other, it fails with
   * `unconfirmed-hiding` and writes nothing. Absent = none accepted.
   */
  readonly acceptedHiddenWords?: readonly string[];
}

/** All data as a backup object, for the pre-merge snapshot. */
function snapshotOf(local: SyncData, takenAt: number): Backup {
  return { schemaVersion: BACKUP_SCHEMA_VERSION, exportedAt: takenAt, ...local };
}

/** Whether a snapshot of `local` could be restored by undo (same validation as any backup). */
function restorable(local: SyncData): boolean {
  return validateBackup(snapshotOf(local, 0)).ok;
}

export interface MergeSummary {
  /**
   * False when the file changed nothing: then nothing was written at all (the snapshot of an
   * earlier merge and the review session stay as they were).
   */
  readonly applied: boolean;
  readonly changes: MergePlan['changes'];
  readonly diagnostics: MergePlan['diagnostics'];
  /** Cards created for merged words that had none (e.g. words from a backup made before M5). */
  readonly generatedCards: number;
}

/** Whether a plan writes anything. */
export function planWrites(plan: MergePlan): boolean {
  const w = plan.writes;
  return w.decks.length + w.words.length + w.cards.length + w.reviewLogs.length > 0;
}

/** Validates the backup like Restore and computes what merging it would change. Writes nothing. */
export async function previewMerge(
  db: HanziDb,
  raw: unknown,
  clock: Clock,
): Promise<Result<MergePreview, BackupError>> {
  const prepared = prepareBackup(raw);
  if (!prepared.ok) return prepared;
  const incoming = prepared.value;
  const local = await db.transaction('r', [db.decks, db.words, db.cards, db.reviewLogs], () =>
    readSyncData(db),
  );
  const conflicts = conflictingLogIds(local, incoming);
  if (conflicts.length > 0) return err({ kind: 'log-conflict', logIds: conflicts });
  const plan = planMerge(local, incoming);
  const now = clock.now();
  return ok({
    exportedAt: incoming.exportedAt,
    changes: plan.changes,
    diagnostics: plan.diagnostics,
    futureRows: { incoming: countFutureRows(incoming, now), local: countFutureRows(local, now) },
    undoAvailable: restorable(local),
  });
}

/**
 * Merges the backup into the device data in ONE transaction: recomputes the merge from the
 * current data (it may have changed since the preview), saves the pre-merge snapshot first (if it
 * does not fit, nothing is applied), writes only the changed rows, rebuilds characters, clears the
 * review session and generates missing cards. `meta` is not merged.
 */
export async function mergeBackup(
  db: HanziDb,
  raw: unknown,
  deps: EntityDeps,
  options: MergeOptions = {},
): Promise<Result<MergeSummary, BackupError>> {
  const prepared = prepareBackup(raw);
  if (!prepared.ok) return prepared;
  const incoming = prepared.value;

  try {
    return await db.transaction(
      'rw',
      backupTables(db),
      async (): Promise<Result<MergeSummary, BackupError>> => {
        const local = await readSyncData(db);
        // Checked again here: the data may have changed since the preview.
        const conflicts = conflictingLogIds(local, incoming);
        if (conflicts.length > 0) return err({ kind: 'log-conflict', logIds: conflicts } as const);
        const plan = planMerge(local, incoming);
        const summary = { changes: plan.changes, diagnostics: plan.diagnostics };
        // Nothing to change (e.g. the same file merged twice): keep the earlier snapshot, so
        // "Undo merge" still goes back to before the real merge, and the review session.
        if (!planWrites(plan)) return ok({ ...summary, applied: false, generatedCards: 0 });

        const accepted = new Set(options.acceptedHiddenWords ?? []);
        const unconfirmed = [
          ...plan.diagnostics.studiedWordsDeactivated,
          ...plan.diagnostics.wordsHiddenByDeletedCopy,
        ].filter((w) => !accepted.has(w.id));
        if (unconfirmed.length > 0) {
          return err({
            kind: 'unconfirmed-hiding',
            hanzi: unconfirmed.map((w) => w.hanzi),
          } as const);
        }

        const takenAt = deps.clock.now();
        const backup = snapshotOf(local, takenAt);
        const keepSnapshot = validateBackup(backup).ok;
        if (!keepSnapshot && options.withoutUndo !== true) {
          return err({ kind: 'undo-unavailable' } as const);
        }

        await db.decks.bulkPut([...plan.writes.decks]);
        await db.words.bulkPut([...plan.writes.words]);
        await db.cards.bulkPut([...plan.writes.cards]);
        await db.reviewLogs.bulkPut([...plan.writes.reviewLogs]);
        await rebuildCharacters(db, plan.merged.words);
        await db.meta.delete('session');
        const generatedCards = await generateMissingCards(db, deps);
        if (keepSnapshot) {
          // Saved last, with the fingerprint of the merged data; if it does not fit (quota), the
          // whole transaction aborts and nothing is applied.
          const after = fingerprint(await readSyncData(db));
          const snapshot: PreMergeSnapshot = { takenAt, backup, after };
          await db.meta.put({ key: 'preMerge', value: snapshot });
        } else {
          // An older snapshot would undo this merge too, and everything since: drop it.
          await db.meta.delete('preMerge');
        }
        return ok({ ...summary, applied: true, generatedCards });
      },
    );
  } catch (e) {
    return err(writeError(e));
  }
}

function readSnapshot(db: HanziDb): Promise<PreMergeSnapshot | undefined> {
  return createMetaRepository(db).get('preMerge');
}

export interface UndoInfo {
  readonly takenAt: number;
  /**
   * Everything changed on this device since the merge (current data compared with the data right
   * after it, not by timestamps): undoing discards it.
   */
  readonly changesSince: ChangesSince;
}

/** Whether a merge can be undone, and what undoing it would discard. */
export async function undoInfo(db: HanziDb): Promise<UndoInfo | undefined> {
  return db.transaction('r', [db.meta, db.decks, db.words, db.cards, db.reviewLogs], async () => {
    const snapshot = await readSnapshot(db);
    if (!snapshot) return undefined;
    const current = await readSyncData(db);
    return { takenAt: snapshot.takenAt, changesSince: changesSince(snapshot.after, current) };
  });
}

/** Drops the pre-merge snapshot (frees its storage; "Undo merge" is no longer offered). */
export async function discardUndo(db: HanziDb): Promise<void> {
  await db.meta.delete('preMerge');
}

/** The pre-merge data as a backup object, to save it as a file. */
export async function preMergeBackup(db: HanziDb): Promise<unknown> {
  return (await readSnapshot(db))?.backup;
}

/**
 * Replaces all data with the pre-merge snapshot (validated like any backup) and drops the
 * snapshot, in one transaction.
 */
export async function undoMerge(
  db: HanziDb,
  deps: EntityDeps,
): Promise<Result<ImportSummary, BackupError>> {
  try {
    return await db.transaction('rw', backupTables(db), async () => {
      const snapshot = await readSnapshot(db);
      if (!snapshot) return err({ kind: 'no-snapshot' } as const);
      const prepared = prepareBackup(snapshot.backup);
      if (!prepared.ok) return prepared;
      return ok(await replaceAllData(db, prepared.value, deps));
    });
  } catch (e) {
    return err(writeError(e));
  }
}
