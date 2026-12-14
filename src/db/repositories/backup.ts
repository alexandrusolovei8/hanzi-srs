import { backupFileName } from '../../domain/backupStatus.ts';
import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import type { Result } from '../../domain/result.ts';
import {
  exportBackup,
  importBackup,
  parseBackupJson,
  previewBackup,
  type BackupPreview,
  type ImportSummary,
} from '../backup/backup.ts';
import type { BackupError } from '../backup/format.ts';
import {
  discardUndo,
  mergeBackup,
  preMergeBackup,
  previewMerge,
  undoInfo,
  undoMerge,
  type MergeOptions,
  type MergePreview,
  type MergeSummary,
  type UndoInfo,
} from '../backup/merge.ts';
import {
  mergeForSync,
  type SyncMergeError,
  type SyncMergeOptions,
  type SyncMergeResult,
} from '../backup/sync.ts';
import type { HanziDb } from '../database.ts';
import { createMetaRepository } from './meta.ts';

export interface BackupFile {
  readonly name: string;
  readonly json: string;
  /** Snapshot time; recorded as `lastExportAt` once the file is shared or saved. */
  readonly exportedAt: number;
}

/** What restoring would replace: the data currently on this device (non-deleted rows). */
export interface DeviceDataCounts {
  readonly words: number;
  readonly reviewLogs: number;
}

/** UI-facing backup operations: export to a file, the last-export reminder, preview and restore. */
export function createBackupRepository(db: HanziDb, deps: EntityDeps) {
  const meta = createMetaRepository(db);

  return {
    async createFile(timeZone: string): Promise<BackupFile> {
      const backup = await exportBackup(db, deps.clock);
      return {
        name: backupFileName(backup.exportedAt, timeZone),
        json: JSON.stringify(backup),
        exportedAt: backup.exportedAt,
      };
    },

    /** Call only after the file actually left the app (shared or downloaded), not on cancel. */
    async markExported(file: Pick<BackupFile, 'exportedAt'>): Promise<void> {
      await meta.set('lastExportAt', file.exportedAt);
    },

    lastExportAt(): Promise<number | undefined> {
      return meta.get('lastExportAt');
    },

    async deviceCounts(): Promise<DeviceDataCounts> {
      return db.transaction('r', [db.words, db.reviewLogs], async () => ({
        words: await db.words.filter((w) => !isDeleted(w)).count(),
        reviewLogs: await db.reviewLogs.count(),
      }));
    },

    /** Parses, migrates and validates the file text; writes nothing. */
    preview(text: string): Result<BackupPreview, BackupError> {
      const raw = parseBackupJson(text);
      return raw.ok ? previewBackup(raw.value) : raw;
    },

    /** Replaces ALL data on this device with the backup, in one transaction (see importBackup). */
    async restore(text: string): Promise<Result<ImportSummary, BackupError>> {
      const raw = parseBackupJson(text);
      if (!raw.ok) return raw;
      return importBackup(db, raw.value, deps);
    },

    /** What merging the file into this device's data would change; writes nothing. */
    async previewMerge(text: string): Promise<Result<MergePreview, BackupError>> {
      const raw = parseBackupJson(text);
      return raw.ok ? previewMerge(db, raw.value, deps.clock) : raw;
    },

    /** Combines the file with this device's data, in one transaction (see mergeBackup). */
    async merge(
      text: string,
      options: MergeOptions = {},
    ): Promise<Result<MergeSummary, BackupError>> {
      const raw = parseBackupJson(text);
      if (!raw.ok) return raw;
      return mergeBackup(db, raw.value, deps, options);
    },

    /**
     * Cloud sync step: merges the server copy (a backup object, or undefined when there is none)
     * and returns the data to upload if the server lacks some of it (see mergeForSync).
     */
    syncMerge(
      remote: unknown,
      options: SyncMergeOptions = {},
    ): Promise<Result<SyncMergeResult, SyncMergeError>> {
      return mergeForSync(db, remote, deps, options);
    },

    /** Call once the server copy holds everything this device has. */
    async markSynced(): Promise<number> {
      const at = deps.clock.now();
      await meta.set('lastSyncAt', at);
      return at;
    },

    lastSyncAt(): Promise<number | undefined> {
      return meta.get('lastSyncAt');
    },

    /** Present only while the pre-merge snapshot exists. */
    undoInfo(): Promise<UndoInfo | undefined> {
      return undoInfo(db);
    },

    /** Frees the pre-merge copy; "Undo merge" is no longer offered. */
    discardUndo(): Promise<void> {
      return discardUndo(db);
    },

    undoMerge(): Promise<Result<ImportSummary, BackupError>> {
      return undoMerge(db, deps);
    },

    /** The pre-merge snapshot as a file, to keep it outside the app. */
    async preMergeFile(timeZone: string): Promise<BackupFile | undefined> {
      const info = await undoInfo(db);
      const backup = await preMergeBackup(db);
      if (!info || backup === undefined) return undefined;
      return {
        name: backupFileName(info.takenAt, timeZone).replace('-backup-', '-pre-merge-'),
        json: JSON.stringify(backup),
        exportedAt: info.takenAt,
      };
    },
  };
}

export type BackupRepository = ReturnType<typeof createBackupRepository>;
