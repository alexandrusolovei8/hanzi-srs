import { describe, expect, it } from 'vitest';
import { describeBackupError } from './messages.ts';

describe('describeBackupError', () => {
  it('explains each error in user terms', () => {
    expect(
      describeBackupError({
        kind: 'file-too-large',
        bytes: 60 * 1024 * 1024,
        maxBytes: 50 * 1024 * 1024,
      }),
    ).toContain('60.0 MB; the limit is 50.0 MB');
    expect(describeBackupError({ kind: 'not-utf8' })).toContain('not a Hanzi SRS backup');
    expect(describeBackupError({ kind: 'invalid-json', message: 'x' })).toContain('Export backup');
    expect(describeBackupError({ kind: 'unsupported-version', found: 9, supported: 1 })).toContain(
      'newer version of the app (format 9',
    );
    expect(describeBackupError({ kind: 'write-failed', message: 'QuotaExceededError' })).toContain(
      'current data was not changed',
    );
  });

  it('explains a full device and a missing pre-merge snapshot', () => {
    expect(describeBackupError({ kind: 'storage-full' })).toContain('Nothing was changed');
    expect(describeBackupError({ kind: 'no-snapshot' })).toContain('no merge to undo');
    expect(describeBackupError({ kind: 'undo-unavailable' })).toContain(
      'without the option to undo',
    );
    expect(describeBackupError({ kind: 'unconfirmed-hiding', hanzi: ['书', '好'] })).toContain(
      'words you have not confirmed: 书, 好',
    );
    expect(describeBackupError({ kind: 'log-conflict', logIds: ['a'] })).toContain(
      '1 review in it has the same id',
    );
    expect(describeBackupError({ kind: 'log-conflict', logIds: ['a', 'b'] })).toContain(
      '2 reviews in it have',
    );
  });

  it('does not call an unreadable file an invalid backup', () => {
    const text = describeBackupError({ kind: 'read-failed' });
    expect(text).toContain('could not be read');
    expect(text).not.toContain('not a Hanzi SRS backup');
  });

  it('lists the first validation issues and how many more there are', () => {
    const issues = [
      { path: 'words[0].hanzi', message: 'expected a string' },
      { path: '', message: 'expected a JSON object' },
      { path: 'cards[1].state', message: 'expected a card state' },
      { path: 'cards[2].state', message: 'expected a card state' },
    ];
    expect(describeBackupError({ kind: 'invalid', issues })).toBe(
      'The backup file is damaged or incomplete: words[0].hanzi: expected a string; expected a JSON object; cards[1].state: expected a card state (and 1 more).',
    );
    expect(describeBackupError({ kind: 'invalid', issues: issues.slice(0, 1) })).toBe(
      'The backup file is damaged or incomplete: words[0].hanzi: expected a string.',
    );
  });
});
