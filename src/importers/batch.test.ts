import { describe, expect, it } from 'vitest';
import { err, ok } from '../domain/result.ts';
import { checkFileCount, combineFiles, uniqueFileNames, type FileOutcome } from './batch.ts';
import { IMPORT_LIMITS, type RawEntry } from './types.ts';

const rows = (...hanzi: string[]): RawEntry[] => hanzi.map((h, i) => ({ line: i + 2, hanzi: h }));
const good = (fileName: string, ...hanzi: string[]): FileOutcome => ({
  fileName,
  result: ok(rows(...hanzi)),
});
const bad = (fileName: string): FileOutcome => ({
  fileName,
  result: err([{ kind: 'not-utf8' }]),
});

describe('uniqueFileNames', () => {
  it('keeps distinct names and numbers repeated ones', () => {
    expect(uniqueFileNames(['a.csv', 'b.csv', 'a.csv', 'a.csv'])).toEqual([
      'a.csv',
      'b.csv',
      'a.csv (2)',
      'a.csv (3)',
    ]);
  });

  it('skips a suffix already taken by a real file name', () => {
    expect(uniqueFileNames(['a.csv (2)', 'a.csv', 'a.csv'])).toEqual([
      'a.csv (2)',
      'a.csv',
      'a.csv (3)',
    ]);
  });
});

describe('checkFileCount', () => {
  it('refuses zero files and more than the limit', () => {
    expect(checkFileCount(0)).toEqual(err({ kind: 'no-files' }));
    expect(checkFileCount(IMPORT_LIMITS.maxFiles).ok).toBe(true);
    expect(checkFileCount(IMPORT_LIMITS.maxFiles + 1)).toEqual(
      err({
        kind: 'too-many-files',
        files: IMPORT_LIMITS.maxFiles + 1,
        maxFiles: IMPORT_LIMITS.maxFiles,
      }),
    );
  });
});

describe('combineFiles', () => {
  it('concatenates rows in pick order, each tagged with its file', () => {
    const result = combineFiles([good('a.csv', '你'), good('b.csv', '好', '们')]);
    expect(result).toEqual(
      ok({
        fileNames: ['a.csv', 'b.csv'],
        entries: [
          { line: 2, hanzi: '你', file: 'a.csv' },
          { line: 2, hanzi: '好', file: 'b.csv' },
          { line: 3, hanzi: '们', file: 'b.csv' },
        ],
        failures: [],
      }),
    );
  });

  it('leaves a broken file out and reports it, the others go ahead', () => {
    const result = combineFiles([bad('x.csv'), good('a.csv', '你')]);
    expect(result.ok && result.value.fileNames).toEqual(['a.csv']);
    expect(result.ok && result.value.failures).toEqual([
      { fileName: 'x.csv', errors: [{ kind: 'not-utf8' }] },
    ]);
  });

  it('fails when every file is broken, listing each one', () => {
    expect(combineFiles([bad('x.csv'), bad('x.csv')])).toEqual(
      err({
        kind: 'all-files-failed',
        failures: [
          { fileName: 'x.csv', errors: [{ kind: 'not-utf8' }] },
          { fileName: 'x.csv (2)', errors: [{ kind: 'not-utf8' }] },
        ],
      }),
    );
  });

  it('identifies rows of two files with the same name', () => {
    const result = combineFiles([good('a.csv', '你'), good('a.csv', '好')]);
    expect(result.ok && result.value.entries.map((e) => e.file)).toEqual(['a.csv', 'a.csv (2)']);
  });

  it('refuses no files, too many files and too many rows in total', () => {
    expect(combineFiles([])).toEqual(err({ kind: 'no-files' }));
    const many = Array.from({ length: IMPORT_LIMITS.maxFiles + 1 }, (_, i) =>
      good(`${String(i)}.csv`, '你'),
    );
    expect(combineFiles(many).ok).toBe(false);

    const half = Array.from({ length: IMPORT_LIMITS.maxTotalRows / 2 + 1 }, () => '你');
    expect(combineFiles([good('a.csv', ...half), good('b.csv', ...half)])).toEqual(
      err({
        kind: 'too-many-total-rows',
        rows: IMPORT_LIMITS.maxTotalRows + 2,
        maxRows: IMPORT_LIMITS.maxTotalRows,
      }),
    );
  });
});
