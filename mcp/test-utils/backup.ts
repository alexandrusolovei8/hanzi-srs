// Synthetic backups for mcp/ tests. Never real data: nothing here reads private/ or HANZI_DATA_DIR.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BACKUP_SCHEMA_VERSION, type Backup } from '../../src/db/backup/format.ts';
import { CardState, Grade, type Card, type ReviewLog } from '../../src/domain/card.ts';
import type { Deck } from '../../src/domain/deck.ts';
import { fakeDeps } from '../../src/domain/test-utils/fakes.ts';
import { makeCard, makeReviewLog } from '../../src/domain/test-utils/fixtures.ts';
import type { Word } from '../../src/domain/word.ts';

export const DAY_MS = 24 * 60 * 60_000;
/** 2026-03-02 10:00 in Madrid; the study day (cutoff 04:00) started at 03:00 UTC. */
export const NOW = Date.UTC(2026, 2, 2, 9);
export const TIME_ZONE = 'Europe/Madrid';

export function deck(id: string, name: string, extra: Partial<Deck> = {}): Deck {
  return { id, name, createdAt: 0, updatedAt: 0, ...extra };
}

export function word(id: string, deckId: string, hanzi: string, extra: Partial<Word> = {}): Word {
  return {
    id,
    deckId,
    hanzi,
    pinyin: 'pīn',
    meaning: 'meaning',
    meaningSource: 'user',
    tags: [],
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

export function card(id: string, wordId: string, extra: Partial<Card> = {}): Card {
  return makeCard(fakeDeps(), wordId, 'recognition', { id, createdAt: 1, dueAt: NOW, ...extra });
}

export function log(id: string, c: Card, extra: Partial<ReviewLog> = {}): ReviewLog {
  return makeReviewLog(fakeDeps(), c, { id, reviewedAt: NOW - DAY_MS, ...extra });
}

/**
 * Two decks: "HSK 1" (你好 due for review, 谢谢 new, 再见 deleted) and "Food" (米饭 new, 面条 with
 * lapses and an "Again" yesterday).
 */
export function syntheticBackup(overrides: Partial<Backup> = {}): Backup {
  const cards = [
    card('c-nihao', 'w-nihao', { state: CardState.Review, dueAt: NOW - DAY_MS, reps: 3 }),
    card('c-xiexie', 'w-xiexie'),
    card('c-zaijian', 'w-zaijian', { deletedAt: 5 }),
    card('c-mifan', 'w-mifan'),
    card('c-miantiao', 'w-miantiao', {
      state: CardState.Review,
      dueAt: NOW + 3 * DAY_MS,
      lapses: 2,
    }),
  ];
  const byId = new Map(cards.map((c) => [c.id, c]));
  const at = (id: string) => byId.get(id) as Card;
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: NOW - 2 * 60 * 60_000,
    decks: [
      deck('d-hsk1', 'HSK 1'),
      deck('d-food', 'Food'),
      deck('d-old', 'Old', { deletedAt: 9 }),
    ],
    words: [
      word('w-nihao', 'd-hsk1', '你好', { pinyin: 'nǐ hǎo', meaning: 'hello' }),
      word('w-xiexie', 'd-hsk1', '谢谢', { pinyin: 'xièxie', meaning: 'thank you' }),
      word('w-zaijian', 'd-hsk1', '再见', { pinyin: 'zàijiàn', meaning: 'bye', deletedAt: 5 }),
      word('w-mifan', 'd-food', '米饭', { pinyin: 'mǐfàn', meaning: 'rice' }),
      word('w-miantiao', 'd-food', '面条', { pinyin: 'miàntiáo', meaning: 'noodles' }),
    ],
    cards,
    reviewLogs: [
      log('l-1', at('c-nihao'), { reviewedAt: NOW - 5 * DAY_MS }),
      log('l-2', at('c-miantiao'), { rating: Grade.Again, reviewedAt: NOW - DAY_MS }),
    ],
    ...overrides,
  };
}

export interface TempDataDir {
  readonly root: string;
  readonly backups: string;
  readonly outbox: string;
  /** Writes `backups/<name>` (JSON for an object, raw otherwise). */
  writeBackup(name: string, content: unknown): Promise<string>;
  cleanup(): Promise<void>;
}

/** A fresh data folder under the OS temp folder, with backups/ and outbox/. */
export async function tempDataDir(): Promise<TempDataDir> {
  const root = await mkdtemp(path.join(tmpdir(), 'hanzi-mcp-test-'));
  const backups = path.join(root, 'backups');
  const outbox = path.join(root, 'outbox');
  await mkdir(backups);
  await mkdir(outbox);
  return {
    root,
    backups,
    outbox,
    async writeBackup(name, content) {
      const file = path.join(backups, name);
      const data =
        typeof content === 'string' || content instanceof Uint8Array
          ? content
          : JSON.stringify(content);
      await writeFile(file, data);
      return file;
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}
