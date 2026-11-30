import { Dexie } from 'dexie';
import { describe, expect, it } from 'vitest';
import { writeError } from './backup.ts';

const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
const full = { kind: 'storage-full' };

describe('writeError — a full device in every shape IndexedDB/Dexie reports it', () => {
  it('a QuotaExceededError DOMException, by name', () => {
    expect(writeError(quota())).toEqual(full);
  });

  it("Dexie's own QuotaExceededError", () => {
    expect(writeError(new Dexie.QuotaExceededError('full', quota()))).toEqual(full);
  });

  it('an AbortError at commit whose cause is the quota', () => {
    expect(writeError(new Dexie.AbortError('Transaction aborted', quota()))).toEqual(full);
  });

  it('a quota error nested more than one level deep', () => {
    const nested = new Dexie.AbortError(
      'Transaction aborted',
      new Dexie.QuotaExceededError('full', quota()),
    );
    expect(writeError(new Dexie.DatabaseClosedError('closed', nested))).toEqual(full);
  });

  it('a BulkError whose failures include the quota', () => {
    const bulk = new Dexie.BulkError('bulkPut(): 1 of 2 operations failed', {
      0: new Dexie.ConstraintError('dup'),
      1: quota(),
    });
    expect(writeError(bulk)).toEqual(full);
  });

  it('anything else is a generic write failure (not guessed from the message)', () => {
    expect(writeError(new Dexie.AbortError('Transaction aborted'))).toMatchObject({
      kind: 'write-failed',
    });
    expect(writeError(new Error('QuotaExceededError'))).toMatchObject({ kind: 'write-failed' });
    expect(writeError('boom')).toEqual({ kind: 'write-failed', message: 'boom' });
    const cyclic = new Dexie.AbortError('loop');
    (cyclic as { inner: unknown }).inner = cyclic;
    expect(writeError(cyclic)).toMatchObject({ kind: 'write-failed' });
  });
});
