// @vitest-environment node
import { mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import {
  BACKUPS_MAX_ENTRIES,
  describeFileError,
  openDataDir,
  OUTBOX_MAX_FILES,
  OUTBOX_MAX_SUFFIX,
  parseBackup,
  readLatestBackup,
  writeOutboxFile,
  type DataDir,
  type FileError,
} from './files.ts';
import { syntheticBackup, tempDataDir, type TempDataDir } from './test-utils/backup.ts';

let tmp: TempDataDir;
beforeEach(async () => {
  tmp = await tempDataDir();
});
afterEach(async () => {
  await tmp.cleanup();
});

async function open(): Promise<DataDir> {
  const dir = await openDataDir(tmp.root);
  if (!dir.ok) throw new Error(describeFileError(dir.error));
  return dir.value;
}

/** Creates a link, or skips the test where the OS does not allow it (Windows without privilege). */
async function linkOrSkip(ctx: TestContext, target: string, at: string, type: 'file' | 'dir') {
  try {
    await symlink(target, at, type === 'dir' && process.platform === 'win32' ? 'junction' : type);
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'EPERM') ctx.skip();
    throw e;
  }
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe('openDataDir', () => {
  it('resolves the data folder and creates missing subfolders', async () => {
    await rm(tmp.outbox, { recursive: true });
    const dir = await open();
    expect(path.relative(dir.root, dir.backups)).toBe('backups');
    expect(path.relative(dir.root, dir.outbox)).toBe('outbox');
    expect(await readdir(tmp.root)).toEqual(expect.arrayContaining(['backups', 'outbox']));
  });

  it('fails when the data folder does not exist or is a file', async () => {
    const missing = await openDataDir(path.join(tmp.root, 'missing'));
    expect(missing).toMatchObject({ ok: false, error: { kind: 'not-a-directory' } });
    const file = path.join(tmp.root, 'file.txt');
    await writeFile(file, 'x');
    expect(await openDataDir(file)).toMatchObject({
      ok: false,
      error: { kind: 'not-a-directory' },
    });
  });

  it('refuses a subfolder that is a file', async () => {
    await rm(tmp.backups, { recursive: true });
    await writeFile(tmp.backups, 'x');
    expect(await openDataDir(tmp.root)).toEqual({
      ok: false,
      error: { kind: 'not-a-directory', name: 'backups' },
    });
  });

  it('refuses a subfolder that is a link to somewhere else', async (ctx) => {
    const outside = await tempDataDir();
    try {
      await rm(tmp.outbox, { recursive: true });
      await linkOrSkip(ctx, outside.root, tmp.outbox, 'dir');
      expect(await openDataDir(tmp.root)).toEqual({
        ok: false,
        error: { kind: 'link-refused', name: 'outbox' },
      });
    } finally {
      await outside.cleanup();
    }
  });
});

describe('readLatestBackup', () => {
  it('reads and validates the newest .json file, ignoring other entries', async () => {
    const old = await tmp.writeBackup('old.json', syntheticBackup({ exportedAt: 1 }));
    const recent = await tmp.writeBackup('recent.JSON', syntheticBackup({ exportedAt: 2 }));
    await tmp.writeBackup('notes.txt', 'not a backup');
    await mkdir(path.join(tmp.backups, 'folder.json'));
    await utimes(old, 1000, 1000);
    await utimes(recent, 2000, 2000);
    const result = await readLatestBackup(await open());
    expect(result).toMatchObject({ ok: true, value: { name: 'recent.JSON' } });
    expect(result.ok && result.value.backup.exportedAt).toBe(2);
  });

  it('breaks a modification-time tie by name', async () => {
    for (const name of ['a.json', 'b.json']) {
      await utimes(await tmp.writeBackup(name, syntheticBackup()), 1000, 1000);
    }
    expect(await readLatestBackup(await open())).toMatchObject({ value: { name: 'b.json' } });
  });

  it('reports a folder without backups', async () => {
    expect(await readLatestBackup(await open())).toEqual({
      ok: false,
      error: { kind: 'no-backup' },
    });
  });

  it('skips a backup that is a symlink (it may point outside the data folder)', async (ctx) => {
    const outside = await tempDataDir();
    try {
      const target = await outside.writeBackup('secret.json', syntheticBackup());
      await linkOrSkip(ctx, target, path.join(tmp.backups, 'link.json'), 'file');
      expect(await readLatestBackup(await open())).toEqual({
        ok: false,
        error: { kind: 'no-backup' },
      });
    } finally {
      await outside.cleanup();
    }
  });

  it('refuses a folder with too many entries', async () => {
    for (let i = 0; i <= BACKUPS_MAX_ENTRIES; i++) {
      await writeFile(path.join(tmp.backups, `${String(i)}.txt`), '');
    }
    expect(await readLatestBackup(await open())).toEqual({
      ok: false,
      error: { kind: 'too-many-entries', max: BACKUPS_MAX_ENTRIES },
    });
  });

  it('refuses a file over the size limit before reading it', async () => {
    await tmp.writeBackup('big.json', syntheticBackup());
    expect(await readLatestBackup(await open(), 100)).toEqual({
      ok: false,
      error: { kind: 'file-too-large', name: 'big.json', maxBytes: 100 },
    });
  });

  it.each([
    ['not-utf8', new Uint8Array([0x7b, 0xff, 0x7d])],
    ['invalid-json', '{"schemaVersion":'],
    ['unsupported-version', JSON.stringify({ ...syntheticBackup(), schemaVersion: 99 })],
    ['invalid-backup', JSON.stringify({ ...syntheticBackup(), decks: 'none' })],
  ])('reports %s', async (kind, content) => {
    await tmp.writeBackup('bad.json', content);
    expect(await readLatestBackup(await open())).toMatchObject({
      ok: false,
      error: { kind, name: 'bad.json' },
    });
  });
});

describe('parseBackup', () => {
  it('counts the validation issues', () => {
    const result = parseBackup('x.json', bytes(JSON.stringify({ schemaVersion: 1 })));
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid-backup' } });
    expect(!result.ok && result.error.kind === 'invalid-backup' && result.error.issues).toBe(5);
  });

  it('reports a non-object as an invalid backup', () => {
    expect(parseBackup('x.json', bytes('[]'))).toEqual({
      ok: false,
      error: { kind: 'invalid-backup', name: 'x.json', issues: 1 },
    });
  });
});

describe('writeOutboxFile', () => {
  it('creates the file and never overwrites: a taken name gets a suffix', async () => {
    const dir = await open();
    expect(await writeOutboxFile(dir, 'HSK 1', 'first')).toEqual({ ok: true, value: 'HSK 1.csv' });
    expect(await writeOutboxFile(dir, 'HSK 1', 'second')).toEqual({
      ok: true,
      value: 'HSK 1-2.csv',
    });
    expect(await readFile(path.join(tmp.outbox, 'HSK 1.csv'), 'utf8')).toBe('first');
    expect(await readFile(path.join(tmp.outbox, 'HSK 1-2.csv'), 'utf8')).toBe('second');
    expect((await readdir(tmp.outbox)).sort()).toEqual(['HSK 1-2.csv', 'HSK 1.csv']);
  });

  it.each(['../escape', 'a/b', 'a\\b', 'C:x', 'CON', 'x.csv', ''])(
    'refuses the name %j without touching the outbox',
    async (stem) => {
      const result = await writeOutboxFile(await open(), stem, 'x');
      expect(result).toMatchObject({ ok: false, error: { kind: 'invalid-name' } });
      expect(await readdir(tmp.outbox)).toEqual([]);
      expect(await readdir(tmp.root)).toEqual(['backups', 'outbox']);
    },
  );

  it('refuses to write when the outbox is full', async () => {
    for (let i = 0; i < OUTBOX_MAX_FILES; i++) {
      await writeFile(path.join(tmp.outbox, `${String(i)}.csv`), '');
    }
    expect(await writeOutboxFile(await open(), 'deck', 'x')).toEqual({
      ok: false,
      error: { kind: 'outbox-full', max: OUTBOX_MAX_FILES },
    });
  });

  it('gives up when every suffix is taken, leaving no temporary file', async () => {
    const dir = await open();
    for (let n = 1; n <= OUTBOX_MAX_SUFFIX; n++) {
      await writeFile(path.join(tmp.outbox, n === 1 ? 'deck.csv' : `deck-${String(n)}.csv`), '');
    }
    expect(await writeOutboxFile(dir, 'deck', 'x')).toEqual({
      ok: false,
      error: { kind: 'names-taken', stem: 'deck' },
    });
    expect((await readdir(tmp.outbox)).filter((n) => n.startsWith('.tmp-'))).toEqual([]);
  });

  it('reports a file system error', async () => {
    const dir = await open();
    await rm(tmp.outbox, { recursive: true });
    expect(await writeOutboxFile(dir, 'deck', 'x')).toMatchObject({
      ok: false,
      error: { kind: 'io', code: 'ENOENT' },
    });
  });
});

describe('describeFileError', () => {
  const errors: FileError[] = [
    { kind: 'not-a-directory', name: 'backups' },
    { kind: 'link-refused', name: 'x' },
    { kind: 'outside-data-dir', name: 'x' },
    { kind: 'too-many-entries', max: 1 },
    { kind: 'no-backup' },
    { kind: 'file-too-large', name: 'x', maxBytes: 1 },
    { kind: 'changed-while-reading', name: 'x' },
    { kind: 'not-utf8', name: 'x' },
    { kind: 'invalid-json', name: 'x' },
    { kind: 'unsupported-version', name: 'x' },
    { kind: 'invalid-backup', name: 'x', issues: 2 },
    { kind: 'invalid-name', message: 'bad name' },
    { kind: 'outbox-full', max: 1 },
    { kind: 'names-taken', stem: 'x' },
    { kind: 'io', code: 'EACCES' },
  ];
  it.each(errors)('describes $kind', (error) => {
    expect(describeFileError(error)).toMatch(/\S/);
  });
});
