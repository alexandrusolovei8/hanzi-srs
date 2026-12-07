import { describe, expect, it } from 'vitest';
import {
  describeBatchError,
  describeImportError,
  describeRowError,
  describeRowStatus,
  describeRowWarning,
  FORMAT_HINT,
  STATUS_LABEL,
} from './messages.ts';
import type { ImportError } from './types.ts';
import type { BatchError } from './batch.ts';

describe('describeImportError', () => {
  it('tells the user to save as CSV UTF-8 when decoding fails', () => {
    expect(describeImportError({ kind: 'not-utf8' })).toContain('CSV UTF-8');
  });

  it.each<[ImportError, string]>([
    [{ kind: 'file-too-large', bytes: 3 * 1024 * 1024, maxBytes: 2 * 1024 * 1024 }, '3.0 MB'],
    [{ kind: 'empty' }, 'hanzi, pinyin, meaning, tags'],
    [{ kind: 'no-rows' }, 'no words'],
    [{ kind: 'too-many-rows', rows: 6000, maxRows: 5000 }, '6000 rows'],
    [{ kind: 'unclosed-quote', line: 7 }, 'line 7'],
    [{ kind: 'missing-header', firstRow: '你好, nǐ hǎo' }, '"你好, nǐ hǎo"'],
    [{ kind: 'missing-hanzi-column', found: ['pinyin'] }, 'Found: pinyin.'],
    [{ kind: 'missing-hanzi-column', found: [] }, 'No column names found.'],
    [{ kind: 'unknown-column', column: 'pinyn', position: 2 }, 'Column 2 is named "pinyn"'],
    [{ kind: 'empty-column-name', position: 3 }, 'Column 3 has no name'],
    [{ kind: 'duplicate-column', column: 'meaning' }, '"meaning" appears more than once'],
  ])('describes %o', (error, expected) => {
    expect(describeImportError(error)).toContain(expected);
  });

  it('documents the tag separator in the format hint', () => {
    expect(FORMAT_HINT).toContain('"|"');
  });
});

describe('row messages', () => {
  const base = {
    entry: { line: 2, hanzi: '你' },
    errors: [],
    warnings: [],
    pinyinGenerated: false,
  };

  it('labels every status with text', () => {
    expect(Object.values(STATUS_LABEL)).toEqual([
      'New',
      'Restore',
      'Duplicate',
      'Changed',
      'Error',
    ]);
  });

  it('describes row errors', () => {
    expect(describeRowError({ kind: 'missing-hanzi' })).toContain('empty');
    expect(describeRowError({ kind: 'no-han', hanzi: 'abc' })).toContain('"abc"');
    expect(describeRowError({ kind: 'extra-cells', count: 2 })).toContain('2 extra');
  });

  it('describes row warnings', () => {
    expect(describeRowWarning({ kind: 'pinyin-mismatch', suggested: 'nǐ' })).toContain('"nǐ"');
    expect(describeRowWarning({ kind: 'pinyin-no-tones', suggested: 'nǐ' })).toContain('no tone');
    expect(describeRowWarning({ kind: 'non-han', chars: ['!', 'a'] })).toContain('! a');
  });

  it('explains each status', () => {
    expect(describeRowStatus({ ...base, status: 'new' })).toBe('');
    expect(describeRowStatus({ ...base, status: 'error' })).toBe('');
    expect(describeRowStatus({ ...base, status: 'restore' })).toContain('deleted');
    expect(describeRowStatus({ ...base, status: 'duplicate', duplicateOfLine: 1 })).toContain(
      'line 1',
    );
    expect(describeRowStatus({ ...base, status: 'duplicate' })).toContain('Already');
  });

  it('names the other file for a duplicate across files, not for one in the same file', () => {
    const inB = { ...base, entry: { ...base.entry, file: 'b.csv' }, status: 'duplicate' as const };
    expect(describeRowStatus({ ...inB, duplicateOfLine: 4, duplicateOfFile: 'a.csv' })).toBe(
      'Same hanzi as a.csv, line 4; skipped.',
    );
    expect(describeRowStatus({ ...inB, duplicateOfLine: 4, duplicateOfFile: 'b.csv' })).toBe(
      'Same hanzi as line 4; skipped.',
    );
    expect(
      describeRowStatus({ ...base, status: 'changed', changedFields: ['meaning', 'tags'] }),
    ).toContain('meaning, tags');
  });
});

describe('describeBatchError', () => {
  it.each<[BatchError, string]>([
    [{ kind: 'no-files' }, 'at least one file'],
    [{ kind: 'too-many-files', files: 25, maxFiles: 20 }, 'You picked 25 files; the limit is 20'],
    [{ kind: 'too-many-total-rows', rows: 6000, maxRows: 5000 }, '6000 rows'],
  ])('%o', (error, expected) => {
    expect(describeBatchError(error).join(' ')).toContain(expected);
  });

  it('lists every error of every file, prefixed with the file name', () => {
    expect(
      describeBatchError({
        kind: 'all-files-failed',
        failures: [
          { fileName: 'a.csv', errors: [{ kind: 'empty' }, { kind: 'not-utf8' }] },
          { fileName: 'b.csv', errors: [{ kind: 'no-rows' }] },
        ],
      }).map((m) => m.split(':')[0]),
    ).toEqual(['a.csv', 'a.csv', 'b.csv']);
  });
});
