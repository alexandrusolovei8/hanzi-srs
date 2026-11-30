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
  };
}

export type BackupRepository = ReturnType<typeof createBackupRepository>;
