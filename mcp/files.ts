// The only module that touches the file system. Everything stays inside the data folder:
//   <data>/backups/  backup files exported by the app (read only)
//   <data>/outbox/   CSV files the server proposes, for the user to import (create only)
// Names never come from a tool argument as a path: backups are found by listing the folder, and
// outbox names pass the allowlist in names.ts. Symlinks and junctions are refused, and every path
// is checked with realpath to resolve inside the data folder (docs/mcp-security.md).
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { link, lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { BACKUP_MAX_FILE_BYTES, type Backup } from '../src/db/backup/format.ts';
import { migrateBackup } from '../src/db/backup/migrations.ts';
import { validateBackup } from '../src/db/backup/validate.ts';
import { err, ok, type Result } from '../src/domain/result.ts';
import { decodeUtf8 } from '../src/importers/decode.ts';
import { describeNameError, validateName } from './names.ts';

export const BACKUPS_DIR = 'backups';
export const OUTBOX_DIR = 'outbox';
/** Most entries the backups folder may hold (each candidate costs an lstat). */
export const BACKUPS_MAX_ENTRIES = 200;
/** Most files the outbox may hold: the user imports and deletes them; the server never does. */
export const OUTBOX_MAX_FILES = 50;
/** Suffixes tried for a taken outbox name: "deck.csv", "deck-2.csv" … "deck-20.csv". */
export const OUTBOX_MAX_SUFFIX = 20;

const BACKUP_NAME = /\.json$/i;
const TEMP_PREFIX = '.tmp-';

export interface DataDir {
  /** realpath of the data folder. */
  readonly root: string;
  readonly backups: string;
  readonly outbox: string;
}

export type FileError =
  | { readonly kind: 'not-a-directory'; readonly name: string }
  | { readonly kind: 'link-refused'; readonly name: string }
  | { readonly kind: 'outside-data-dir'; readonly name: string }
  | { readonly kind: 'too-many-entries'; readonly max: number }
  | { readonly kind: 'no-backup' }
  | { readonly kind: 'file-too-large'; readonly name: string; readonly maxBytes: number }
  | { readonly kind: 'changed-while-reading'; readonly name: string }
  | { readonly kind: 'not-utf8'; readonly name: string }
  | { readonly kind: 'invalid-json'; readonly name: string }
  | { readonly kind: 'unsupported-version'; readonly name: string }
  | { readonly kind: 'invalid-backup'; readonly name: string; readonly issues: number }
  | { readonly kind: 'invalid-name'; readonly message: string }
  | { readonly kind: 'outbox-full'; readonly max: number }
  | { readonly kind: 'names-taken'; readonly stem: string }
  | { readonly kind: 'io'; readonly code: string };

/** A short message for the tool result. File contents are never echoed back. */
export function describeFileError(error: FileError): string {
  switch (error.kind) {
    case 'not-a-directory':
      return `The data folder has no "${error.name}" folder.`;
    case 'link-refused':
      return `"${error.name}" is a link (symlink or junction): links are not followed.`;
    case 'outside-data-dir':
      return `"${error.name}" resolves outside the data folder.`;
    case 'too-many-entries':
      return `The backups folder has more than ${String(error.max)} entries: remove old files.`;
    case 'no-backup':
      return 'No backup found: export one from the app (Backup › Export) into backups/.';
    case 'file-too-large':
      return `"${error.name}" is larger than ${String(error.maxBytes)} bytes.`;
    case 'changed-while-reading':
      return `"${error.name}" changed while it was being read: try again.`;
    case 'not-utf8':
      return `"${error.name}" is not UTF-8.`;
    case 'invalid-json':
      return `"${error.name}" is not valid JSON.`;
    case 'unsupported-version':
      return `"${error.name}" was exported by a different version of the app.`;
    case 'invalid-backup':
      return `"${error.name}" is not a valid backup (${String(error.issues)} problems).`;
    case 'invalid-name':
      return error.message;
    case 'outbox-full':
      return `The outbox already holds ${String(error.max)} files: import or delete some first.`;
    case 'names-taken':
      return `Every name for "${error.stem}" is taken in the outbox: import or delete some files.`;
    case 'io':
      return `File system error (${error.code}).`;
  }
}

function ioError(e: unknown): FileError {
  const code =
    typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string'
      ? e.code
      : 'unknown';
  return { kind: 'io', code };
}

const hasCode = (e: unknown, code: string) =>
  typeof e === 'object' && e !== null && 'code' in e && e.code === code;

/** True if `child` is `parent` itself or below it (both absolute and resolved). */
function isWithin(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** A real (not linked) folder `name` directly inside `root`, created if missing. */
async function subfolder(root: string, name: string): Promise<Result<string, FileError>> {
  const dir = path.join(root, name);
  try {
    await mkdir(dir);
  } catch (e) {
    if (!hasCode(e, 'EEXIST')) return err(ioError(e));
  }
  try {
    const stats = await lstat(dir);
    if (stats.isSymbolicLink()) return err({ kind: 'link-refused', name });
    if (!stats.isDirectory()) return err({ kind: 'not-a-directory', name });
    // A junction or bind mount that lstat does not report as a link still resolves elsewhere.
    const real = await realpath(dir);
    if (path.relative(root, real) !== name) return err({ kind: 'outside-data-dir', name });
    return ok(real);
  } catch (e) {
    return err(ioError(e));
  }
}

/** Resolves the data folder and its two subfolders. Called once per tool call. */
export async function openDataDir(dataDir: string): Promise<Result<DataDir, FileError>> {
  let root: string;
  try {
    root = await realpath(dataDir);
    if (!(await lstat(root)).isDirectory()) return err({ kind: 'not-a-directory', name: dataDir });
  } catch (e) {
    return hasCode(e, 'ENOENT') ? err({ kind: 'not-a-directory', name: dataDir }) : err(ioError(e));
  }
  const backups = await subfolder(root, BACKUPS_DIR);
  if (!backups.ok) return backups;
  const outbox = await subfolder(root, OUTBOX_DIR);
  if (!outbox.ok) return outbox;
  return ok({ root, backups: backups.value, outbox: outbox.value });
}

const sameFile = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;

/**
 * Reads a regular file of `dir` (a name from readdir) with a size limit. Refuses links, checks
 * the resolved path, and checks that the handle opened is the file that was inspected.
 */
async function readRegularFile(
  dir: string,
  name: string,
  maxBytes: number,
): Promise<Result<Uint8Array, FileError>> {
  const file = path.join(dir, name);
  try {
    const before = await lstat(file, { bigint: true });
    if (before.isSymbolicLink()) return err({ kind: 'link-refused', name });
    if (!before.isFile()) return err({ kind: 'not-a-directory', name });
    if (before.size > BigInt(maxBytes)) return err({ kind: 'file-too-large', name, maxBytes });
    if (!isWithin(dir, await realpath(file))) return err({ kind: 'outside-data-dir', name });

    const handle = await open(file, constants.O_RDONLY);
    try {
      const opened = await handle.stat({ bigint: true });
      if (!sameFile(before, opened)) return err({ kind: 'changed-while-reading', name });
      if (opened.size > BigInt(maxBytes)) return err({ kind: 'file-too-large', name, maxBytes });
      const bytes = await handle.readFile();
      if (bytes.byteLength > maxBytes) return err({ kind: 'file-too-large', name, maxBytes });
      return ok(bytes);
    } finally {
      await handle.close();
    }
  } catch (e) {
    return err(ioError(e));
  }
}

/** The newest `.json` file in backups/ (by modification time, then name). */
async function newestBackupName(dir: string): Promise<Result<string | undefined, FileError>> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.length > BACKUPS_MAX_ENTRIES) {
      return err({ kind: 'too-many-entries', max: BACKUPS_MAX_ENTRIES });
    }
    let best: { name: string; mtimeMs: number } | undefined;
    for (const entry of entries) {
      // Links report isSymbolicLink(), not isFile(), so they are skipped here.
      if (!entry.isFile() || !BACKUP_NAME.test(entry.name)) continue;
      const { mtimeMs } = await lstat(path.join(dir, entry.name));
      if (!best || mtimeMs > best.mtimeMs || (mtimeMs === best.mtimeMs && entry.name > best.name)) {
        best = { name: entry.name, mtimeMs };
      }
    }
    return ok(best?.name);
  } catch (e) {
    return err(ioError(e));
  }
}

export interface LoadedBackup {
  readonly name: string;
  readonly backup: Backup;
}

/** Parses backup bytes the way Restore does: strict UTF-8, JSON, migrate, validate. */
export function parseBackup(name: string, bytes: Uint8Array): Result<Backup, FileError> {
  const text = decodeUtf8(bytes, BACKUP_MAX_FILE_BYTES);
  if (!text.ok) {
    return err(
      text.error.kind === 'file-too-large'
        ? { kind: 'file-too-large', name, maxBytes: BACKUP_MAX_FILE_BYTES }
        : { kind: 'not-utf8', name },
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(text.value);
  } catch {
    return err({ kind: 'invalid-json', name });
  }
  const migrated = migrateBackup(json);
  if (!migrated.ok) {
    return err(
      migrated.error.kind === 'unsupported-version'
        ? { kind: 'unsupported-version', name }
        : {
            kind: 'invalid-backup',
            name,
            issues: 'issues' in migrated.error ? migrated.error.issues.length : 1,
          },
    );
  }
  const valid = validateBackup(migrated.value);
  if (!valid.ok) return err({ kind: 'invalid-backup', name, issues: valid.error.length });
  return ok(valid.value);
}

/** The newest backup in backups/, read and validated. */
export async function readLatestBackup(
  dir: DataDir,
  maxBytes: number = BACKUP_MAX_FILE_BYTES,
): Promise<Result<LoadedBackup, FileError>> {
  const name = await newestBackupName(dir.backups);
  if (!name.ok) return name;
  if (name.value === undefined) return err({ kind: 'no-backup' });
  const bytes = await readRegularFile(dir.backups, name.value, maxBytes);
  if (!bytes.ok) return bytes;
  const backup = parseBackup(name.value, bytes.value);
  return backup.ok ? ok({ name: name.value, backup: backup.value }) : backup;
}

/**
 * Creates `<stem>.csv` in outbox/ (or `<stem>-2.csv` … when taken) with `content`. Never
 * overwrites: the bytes go to a temporary file first (exclusive create, flushed to disk), which is
 * then hard-linked to the final name — a link fails if the name exists, unlike a rename.
 */
export async function writeOutboxFile(
  dir: DataDir,
  stem: string,
  content: string,
): Promise<Result<string, FileError>> {
  const valid = validateName(stem);
  if (!valid.ok) return err({ kind: 'invalid-name', message: describeNameError(valid.error) });

  try {
    const entries = await readdir(dir.outbox);
    if (entries.filter((n) => !n.startsWith(TEMP_PREFIX)).length >= OUTBOX_MAX_FILES) {
      return err({ kind: 'outbox-full', max: OUTBOX_MAX_FILES });
    }
  } catch (e) {
    return err(ioError(e));
  }

  const temp = path.join(dir.outbox, `${TEMP_PREFIX}${randomUUID()}`);
  try {
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    for (let n = 1; n <= OUTBOX_MAX_SUFFIX; n++) {
      const name = n === 1 ? `${valid.value}.csv` : `${valid.value}-${String(n)}.csv`;
      try {
        await link(temp, path.join(dir.outbox, name));
        return ok(name);
      } catch (e) {
        if (!hasCode(e, 'EEXIST')) throw e;
      }
    }
    return err({ kind: 'names-taken', stem: valid.value });
  } catch (e) {
    return err(ioError(e));
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}
