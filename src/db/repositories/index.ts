import type { EntityDeps } from '../../domain/entity.ts';
import type { HanziDb } from '../database.ts';
import { createBackupRepository } from './backup.ts';
import { createCardRepository } from './cards.ts';
import { createCharacterRepository } from './characters.ts';
import { createDeckRepository } from './decks.ts';
import { createImportRepository } from './imports.ts';
import { createMetaRepository } from './meta.ts';
import { createPracticeRepository } from './practice.ts';
import { createReviewRepository } from './review.ts';
import { createReviewLogRepository } from './reviewLogs.ts';
import { createSettingsRepository } from './settings.ts';
import { createStatsRepository } from './stats.ts';
import { createTopicRepository } from './topic.ts';
import { createWordRepository } from './words.ts';

export type { BackupFile, DeviceDataCounts } from './backup.ts';
export type { MergePreview, MergeSummary, UndoInfo } from '../backup/merge.ts';
export type { RepoError } from './errors.ts';
export type { CommitOptions, CommitSummary, DeckTarget, ImportGroup } from './imports.ts';
export type { PracticeDeck } from './practice.ts';
export type { ReviewItem, ReviewOverview, ReviewReadOptions, ReviewState } from './review.ts';
export type { SettingsSaveError } from './settings.ts';

export function createRepositories(db: HanziDb, deps: EntityDeps) {
  return {
    decks: createDeckRepository(db, deps),
    words: createWordRepository(db, deps),
    cards: createCardRepository(db, deps),
    reviewLogs: createReviewLogRepository(db),
    characters: createCharacterRepository(db),
    imports: createImportRepository(db, deps),
    meta: createMetaRepository(db),
    review: createReviewRepository(db, deps),
    topic: createTopicRepository(db),
    practice: createPracticeRepository(db),
    backup: createBackupRepository(db, deps),
    settings: createSettingsRepository(db),
    stats: createStatsRepository(db, deps),
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
