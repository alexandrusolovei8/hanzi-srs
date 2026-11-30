import { describe, expect, it, vi } from 'vitest';
import { Grade } from '../../domain/card.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { DEFAULT_SCHEDULER_SETTINGS } from '../../domain/scheduler.ts';
import { readBackupFile } from '../backup/backup.ts';
import { BACKUP_SCHEMA_VERSION } from '../backup/format.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

/** Two words (one deleted), their cards and one review. */
async function seeded() {
  const ctx = setupRepos();
  const { repos } = ctx;
  unwrap(
    await repos.imports.commit({ kind: 'new', name: 'HSK 1' }, ['你好', '谢谢'].map(candidate), {
      updateChanged: false,
    }),
  );
  const first = (await repos.cards.listActive()).find((c) => c.kind === 'recognition');
  if (!first) throw new Error('setup');
  const fsrs = unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
  unwrap(await repos.review.rate(fsrs, first.id, Grade.Good, 1000));
  const deck = (await repos.decks.list())[0];
  const thanks = (await repos.words.listByDeck(deck?.id ?? '')).find((w) => w.hanzi === '谢谢');
  unwrap(await repos.words.softDelete(thanks?.id ?? ''));
  return ctx;
}

describe('BackupRepository export', () => {
  it('creates a dated JSON file with every row, and records the export only when told to', async () => {
    const { repos, deps } = await seeded();
    const file = await repos.backup.createFile('UTC');
    expect(file.name).toBe('hanzi-srs-backup-2026-01-01.json');
    expect(file.exportedAt).toBe(deps.clock.now());
    const parsed = JSON.parse(file.json) as Record<string, unknown[]>;
    expect(parsed.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsed.words).toHaveLength(2); // includes the soft-deleted word
    expect(parsed.reviewLogs).toHaveLength(1);

    expect(await repos.backup.lastExportAt()).toBeUndefined();
    await repos.backup.markExported(file);
    expect(await repos.backup.lastExportAt()).toBe(file.exportedAt);
  });

  it('counts the data a restore would replace (non-deleted words, all review logs)', async () => {
    const { repos } = await seeded();
    expect(await repos.backup.deviceCounts()).toEqual({ words: 1, reviewLogs: 1 });
  });
});

describe('BackupRepository preview and restore', () => {
  it('previews a backup without writing anything', async () => {
    const source = await seeded();
    const { json, exportedAt } = await source.repos.backup.createFile('UTC');

    const target = setupRepos();
    expect(unwrap(target.repos.backup.preview(json))).toEqual({
      exportedAt,
      decks: 1,
      words: 1,
      cards: 2, // recognition + production of 你好
      reviewLogs: 1,
    });
    expect(await target.db.words.count()).toBe(0);
  });

  it('restores a backup, replacing the data on this device', async () => {
    const source = await seeded();
    const { json } = await source.repos.backup.createFile('UTC');

    const target = setupRepos();
    unwrap(
      await target.repos.imports.commit({ kind: 'new', name: 'Old' }, [candidate('旧')], {
        updateChanged: false,
      }),
    );
    const summary = unwrap(await target.repos.backup.restore(json));
    expect(summary).toMatchObject({ decks: 1, words: 2, reviewLogs: 1, generatedCards: 0 });
    expect((await target.db.words.toArray()).map((w) => w.hanzi).sort()).toEqual(['你好', '谢谢']);
  });

  it('rejects invalid files with a typed error and keeps the current data', async () => {
    const target = setupRepos();
    unwrap(
      await target.repos.imports.commit({ kind: 'new', name: 'Mine' }, [candidate('我')], {
        updateChanged: false,
      }),
    );
    const notJson = target.repos.backup.preview('not json');
    expect(!notJson.ok && notJson.error.kind).toBe('invalid-json');
    const wrongShape = await target.repos.backup.restore(
      JSON.stringify({ schemaVersion: 1, exportedAt: 0, decks: 'x' }),
    );
    expect(!wrongShape.ok && wrongShape.error.kind).toBe('invalid');
    const restoreJson = await target.repos.backup.restore('{');
    expect(!restoreJson.ok && restoreJson.error.kind).toBe('invalid-json');
    expect(await target.db.words.count()).toBe(1);
  });
});

describe('readBackupFile', () => {
  it('reads UTF-8 text and strips a BOM', async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"a":"你"}')]);
    expect(unwrap(await readBackupFile(new Blob([bytes])))).toBe('{"a":"你"}');
  });

  it('reports a file that cannot be read (e.g. an iCloud file not downloaded) as a read failure', async () => {
    const blob = new Blob(['{}']);
    vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new DOMException('x', 'NotReadableError'));
    const result = await readBackupFile(blob);
    expect(!result.ok && result.error.kind).toBe('read-failed');
  });

  it('rejects invalid UTF-8 and files over the size limit before reading them', async () => {
    const latin1 = await readBackupFile(new Blob([new Uint8Array([0x7b, 0xe9, 0x7d])]));
    expect(!latin1.ok && latin1.error.kind).toBe('not-utf8');
    const big = await readBackupFile(new Blob(['12345']), 4);
    expect(!big.ok && big.error).toEqual({ kind: 'file-too-large', bytes: 5, maxBytes: 4 });
  });
});
