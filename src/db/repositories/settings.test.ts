import { describe, expect, it } from 'vitest';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { DEFAULT_SETTINGS, type SettingsInput, type StudySettings } from '../../domain/settings.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { createRepositories, type Repositories } from './index.ts';
import { createTestDb } from '../test-utils/testDb.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

const CUSTOM_INPUT: SettingsInput = {
  desiredRetention: 85,
  newPerDay: 7,
  maxReviewsPerDay: 50,
  cutoffHour: 6,
};
const CUSTOM: StudySettings = {
  desiredRetention: 0.85,
  newPerDay: 7,
  maxReviewsPerDay: 50,
  cutoffHour: 6,
};

function expectSettings(actual: StudySettings, expected: StudySettings) {
  expect(actual.desiredRetention).toBeCloseTo(expected.desiredRetention, 10);
  expect({ ...actual, desiredRetention: 0 }).toEqual({ ...expected, desiredRetention: 0 });
}

async function addWords(repos: Repositories, deck: string, ...hanzi: string[]) {
  unwrap(
    await repos.imports.commit({ kind: 'new', name: deck }, hanzi.map(candidate), {
      updateChanged: false,
    }),
  );
}

describe('SettingsRepository.get (SPEC §5 "Settings")', () => {
  it('nothing stored = all defaults', async () => {
    // SPEC §5 Settings: "Nothing stored = all defaults (the M4a behavior)".
    const { repos } = setupRepos();
    expectSettings(await repos.settings.get(), DEFAULT_SETTINGS);
  });

  it('reads a damaged stored value field by field', async () => {
    // SPEC §5 Settings: "every invalid or missing field falls back to its default".
    const { repos, db } = setupRepos();
    await db.meta.put({
      key: 'settings',
      value: { desiredRetention: 1.5, newPerDay: 3, maxReviewsPerDay: '10' },
    });
    expectSettings(await repos.settings.get(), { ...DEFAULT_SETTINGS, newPerDay: 3 });
  });

  it('a stored value that is not an object reads as the defaults', async () => {
    const { repos, db } = setupRepos();
    await db.meta.put({ key: 'settings', value: 'broken' });
    expectSettings(await repos.settings.get(), DEFAULT_SETTINGS);
  });
});

describe('SettingsRepository.get — stored desired retention is a whole percent (SPEC §5 "Settings")', () => {
  it('a stored 0.85 reads as 0.85', async () => {
    // SPEC §5 Settings: "A stored desired retention is valid only if it is a whole percent within
    // the limits (0.85 is …)".
    const { repos, db } = setupRepos();
    await db.meta.put({ key: 'settings', value: { ...CUSTOM, desiredRetention: 0.85 } });
    expectSettings(await repos.settings.get(), CUSTOM);
  });

  it('a stored 0.855 reads as the default 0.90, the other fields are kept', async () => {
    // SPEC §5 Settings: "0.855 is not and reads as 0.90"; invalid fields fall back one by one.
    const { repos, db } = setupRepos();
    await db.meta.put({ key: 'settings', value: { ...CUSTOM, desiredRetention: 0.855 } });
    expectSettings(await repos.settings.get(), { ...CUSTOM, desiredRetention: 0.9 });
  });

  it('a stored retention off a whole percent by more than 1e-9 (as x * 100) reads as 0.90', async () => {
    // SPEC §5 Settings: "`x * 100` within 1e-9 of an integer from 70 to 99".
    const { repos, db } = setupRepos();
    await db.meta.put({ key: 'settings', value: { ...CUSTOM, desiredRetention: 0.85 + 1e-10 } });
    expectSettings(await repos.settings.get(), { ...CUSTOM, desiredRetention: 0.9 });
    await db.meta.put({ key: 'settings', value: { ...CUSTOM, desiredRetention: 0.85 + 1e-12 } });
    expectSettings(await repos.settings.get(), CUSTOM);
  });
});

describe('SettingsRepository.get — stored desired retention is normalized (SPEC §5 "Settings")', () => {
  it('a valid stored retention reads as exactly round(x * 100) / 100', async () => {
    // SPEC §5 Settings: "a valid stored value is read normalized to `round(x * 100) / 100`
    // (0.7 + 1e-12 reads as exactly 0.70)".
    const { repos, db } = setupRepos();
    for (const [stored, expected] of [
      [0.7 + 1e-12, 0.7],
      [0.99 - 1e-12, 0.99],
      [0.85 + 1e-12, 0.85],
    ] as const) {
      await db.meta.put({ key: 'settings', value: { ...CUSTOM, desiredRetention: stored } });
      const read = await repos.settings.get();
      expect(read.desiredRetention, `stored ${String(stored)}`).toBe(expected);
      expect(read).toEqual({ ...CUSTOM, desiredRetention: expected });
    }
  });
});

describe('SettingsRepository.save (SPEC §5 "Settings")', () => {
  it('saves valid values in meta "settings", retention as a fraction', async () => {
    // SPEC §5 Settings: one device-local value in `meta` (`settings`); retention stored as 0.70–0.99.
    const { repos } = setupRepos();
    const saved = unwrap(await repos.settings.save(CUSTOM_INPUT));
    expectSettings(saved, CUSTOM);
    expectSettings(await repos.settings.get(), CUSTOM);
    const stored = await repos.meta.get('settings');
    expect(stored?.desiredRetention).toBeCloseTo(0.85, 10);
  });

  it('saves nothing when any field is invalid, and reports one error per invalid field', async () => {
    // SPEC §5 Settings: "saves nothing until all are valid".
    const { repos, db } = setupRepos();
    const result = await repos.settings.save({
      ...CUSTOM_INPUT,
      desiredRetention: 100,
      cutoffHour: undefined,
    });
    if (result.ok) throw new Error('expected an error');
    if (result.error.kind !== 'invalid') throw new Error(`unexpected ${result.error.kind}`);
    expect(result.error.errors.map((e) => e.field).sort()).toEqual([
      'cutoffHour',
      'desiredRetention',
    ]);
    expect(await db.meta.get('settings')).toBeUndefined();
    expectSettings(await repos.settings.get(), DEFAULT_SETTINGS);
  });

  it('an invalid save keeps the previously saved values', async () => {
    // SPEC §5 Settings: "saves nothing until all are valid" (not even the valid fields).
    const { repos } = setupRepos();
    unwrap(await repos.settings.save(CUSTOM_INPUT));
    const result = await repos.settings.save({ ...CUSTOM_INPUT, newPerDay: 30, cutoffHour: 24 });
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    expectSettings(await repos.settings.get(), CUSTOM);
  });

  it('does not move any due date when desired retention changes', async () => {
    // SPEC §5 Settings: "Changing it does not move any due date".
    const { repos } = setupRepos();
    await addWords(repos, 'HSK 1', '你好', '谢谢');
    const before = await repos.cards.listActive();
    unwrap(await repos.settings.save({ ...CUSTOM_INPUT, desiredRetention: 70 }));
    expect(await repos.cards.listActive()).toEqual(before);
  });
});

describe('settings are device-local, not in backups or merges (SPEC §5 "Settings")', () => {
  it('the exported backup does not contain the settings', async () => {
    // SPEC §5 Settings: "Device-local, not in backups"; SPEC §5 Backup format.
    const { repos } = setupRepos();
    await addWords(repos, 'HSK 1', '你好');
    unwrap(await repos.settings.save(CUSTOM_INPUT));
    const file = await repos.backup.createFile('UTC');
    const parsed = JSON.parse(file.json) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      ['cards', 'decks', 'exportedAt', 'reviewLogs', 'schemaVersion', 'words'].sort(),
    );
    expect(file.json).not.toContain('desiredRetention');
    expect(file.json).not.toContain('maxReviewsPerDay');
  });

  it('restoring a backup on a new device starts with the defaults', async () => {
    // SPEC §5 Settings: "Restoring a backup on a new device starts with the defaults".
    const source = setupRepos();
    await addWords(source.repos, 'HSK 1', '你好');
    unwrap(await source.repos.settings.save(CUSTOM_INPUT));
    const { json } = await source.repos.backup.createFile('UTC');

    const target = setupRepos();
    unwrap(await target.repos.backup.restore(json));
    expectSettings(await target.repos.settings.get(), DEFAULT_SETTINGS);
  });

  it('Restore never changes the settings', async () => {
    // SPEC §5 Settings: "Restore, Merge and 'Undo merge' never change settings".
    const source = setupRepos();
    await addWords(source.repos, 'HSK 1', '你好');
    unwrap(
      await source.repos.settings.save({
        desiredRetention: 95,
        newPerDay: 100,
        maxReviewsPerDay: 1000,
        cutoffHour: 0,
      }),
    );
    const { json } = await source.repos.backup.createFile('UTC');

    const target = setupRepos();
    await addWords(target.repos, 'Old', '旧');
    unwrap(await target.repos.settings.save(CUSTOM_INPUT));
    unwrap(await target.repos.backup.restore(json));
    expectSettings(await target.repos.settings.get(), CUSTOM);
  });

  it('Merge and "Undo merge" never change the settings', async () => {
    // SPEC §5 Settings: "Restore, Merge and 'Undo merge' never change settings".
    // Another device: its own id sequence, so its rows do not collide with the desktop's.
    const phoneDeps = { clock: fakeClock(), newId: sequentialIds('phone') };
    const phone = { repos: createRepositories(createTestDb().db, phoneDeps) };
    await addWords(phone.repos, 'Food', '米');
    unwrap(
      await phone.repos.settings.save({
        desiredRetention: 75,
        newPerDay: 1,
        maxReviewsPerDay: 2,
        cutoffHour: 12,
      }),
    );
    const { json } = await phone.repos.backup.createFile('UTC');

    const desktop = setupRepos();
    await addWords(desktop.repos, 'HSK 1', '你好');
    unwrap(await desktop.repos.settings.save(CUSTOM_INPUT));

    unwrap(await desktop.repos.backup.merge(json));
    expect((await desktop.db.words.toArray()).map((w) => w.hanzi).sort()).toEqual(['你好', '米']);
    expectSettings(await desktop.repos.settings.get(), CUSTOM);

    // The user changes a setting after the merge; undoing the merge keeps it.
    const changed = unwrap(await desktop.repos.settings.save({ ...CUSTOM_INPUT, newPerDay: 9 }));
    unwrap(await desktop.repos.backup.undoMerge());
    expect((await desktop.db.words.toArray()).map((w) => w.hanzi)).toEqual(['你好']);
    expectSettings(await desktop.repos.settings.get(), changed);
  });
});
