import { Dexie } from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import { CardState, Grade } from '../../domain/card.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { FUTURE_TOLERANCE_MS } from '../../domain/merge.ts';
import { DEFAULT_SCHEDULER_SETTINGS, type Scheduler } from '../../domain/scheduler.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { makeReviewLog } from '../../domain/test-utils/fixtures.ts';
import { generateMissingCards } from '../repositories/cardGeneration.ts';
import { createRepositories } from '../repositories/index.ts';
import { createTestDb } from '../test-utils/testDb.ts';
import { unwrap } from '../test-utils/setup.ts';
import { exportBackup } from './backup.ts';
import { BACKUP_SCHEMA_VERSION } from './format.ts';
import * as migrations from './migrations.ts';

vi.mock('./migrations.ts', { spy: true });

const T0 = Date.UTC(2026, 10, 1, 9);
const HOUR = 3_600_000;

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: 'm',
  tags: [],
  provided: { pinyin: false, meaning: true, tags: false },
});

/** One simulated device: its own database, clock and id sequence. */
function device(name: string, start = T0) {
  const deps = { clock: fakeClock(start), newId: sequentialIds(name) };
  const { db } = createTestDb();
  return { name, db, deps, repos: createRepositories(db, deps) };
}
type Device = ReturnType<typeof device>;

async function addWords(d: Device, ...hanzi: string[]) {
  const [deck] = await d.repos.decks.list();
  const target = deck
    ? ({ kind: 'existing', deckId: deck.id } as const)
    : ({ kind: 'new', name: 'HSK 1' } as const);
  unwrap(await d.repos.imports.commit(target, hanzi.map(candidate), { updateChanged: false }));
}

async function fileOf(d: Device): Promise<string> {
  return (await d.repos.backup.createFile('UTC')).json;
}

/** The user data of a device, without the export time. */
async function dataOf(d: Device) {
  const { exportedAt, ...rest } = await exportBackup(d.db, d.deps.clock);
  return rest;
}

let fsrs: Scheduler | undefined;
async function scheduler(): Promise<Scheduler> {
  fsrs ??= unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
  return fsrs;
}

async function rateFirst(d: Device, kind: 'recognition' | 'production', hanzi: string) {
  const word = (await d.db.words.toArray()).find((w) => w.hanzi === hanzi && !w.deletedAt);
  const card = (await d.repos.cards.listActive()).find(
    (c) => c.wordId === word?.id && c.kind === kind,
  );
  if (!card) throw new Error(`no ${kind} card for ${hanzi} on ${d.name}`);
  d.deps.clock.advance(60_000);
  unwrap(await d.repos.review.rate(await scheduler(), card.id, Grade.Good, 1000));
  return card;
}

/** Two devices that start from the same data (desktop exported, phone restored it). */
async function twoDevices() {
  const desktop = device('desk');
  await addWords(desktop, '你好', '谢谢');
  const phone = device('phone', T0 + HOUR);
  unwrap(await phone.repos.backup.restore(await fileOf(desktop)));
  return { desktop, phone };
}

describe('previewMerge', () => {
  it('summarizes the changes and writes nothing', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const before = await dataOf(desktop);

    const preview = unwrap(await desktop.repos.backup.previewMerge(await fileOf(phone)));

    expect(preview.changes.words).toMatchObject({ added: 1, unchanged: 2 });
    expect(preview.changes.cards.added).toBe(2); // 再见: recognition + production
    expect(preview.futureRows).toEqual({ incoming: 0, local: 0 });
    expect(await dataOf(desktop)).toEqual(before);
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
  });

  it('warns about rows more than 24 h ahead of this device', async () => {
    const { desktop, phone } = await twoDevices();
    phone.deps.clock.set(T0 + FUTURE_TOLERANCE_MS + HOUR + 1); // phone clock is a day ahead
    await addWords(phone, '再见');
    const preview = unwrap(await desktop.repos.backup.previewMerge(await fileOf(phone)));
    expect(preview.futureRows.incoming).toBe(3); // word + 2 cards
    expect(preview.futureRows.local).toBe(0);
  });

  it('rejects a file whose review log has the same id as a local one but other content', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    await rateFirst(desktop, 'recognition', '你好');
    const [log] = await desktop.db.reviewLogs.toArray();
    if (!log) throw new Error('setup');
    // A hand-edited or damaged file: the same log, another rating.
    const file = JSON.parse(await fileOf(phone)) as { reviewLogs: unknown[] };
    const edited = JSON.stringify({
      ...file,
      reviewLogs: [...file.reviewLogs, { ...log, rating: log.rating === 1 ? 4 : 1 }],
    });
    const before = await dataOf(desktop);

    const rejected = { ok: false, error: { kind: 'log-conflict', logIds: [log.id] } };
    expect(await desktop.repos.backup.merge(edited)).toEqual(rejected);
    expect(await dataOf(desktop)).toEqual(before);
    expect(await desktop.repos.backup.previewMerge(edited)).toEqual(rejected);
  });

  it('applies the same migrations and validation as Restore', async () => {
    const { desktop } = await twoDevices();
    const file = JSON.parse(await fileOf(desktop)) as Record<string, unknown>;
    vi.mocked(migrations.migrateBackup).mockClear();
    unwrap(await desktop.repos.backup.previewMerge(JSON.stringify(file)));
    expect(migrations.migrateBackup).toHaveBeenCalledWith(file);

    expect(
      await desktop.repos.backup.previewMerge(JSON.stringify({ ...file, schemaVersion: 99 })),
    ).toMatchObject({ ok: false, error: { kind: 'unsupported-version' } });
    expect(
      await desktop.repos.backup.merge(JSON.stringify({ ...file, words: [{ id: 'x' }] })),
    ).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    expect(await desktop.repos.backup.merge('{')).toMatchObject({
      ok: false,
      error: { kind: 'invalid-json' },
    });
  });
});

describe('mergeBackup', () => {
  it('combines both devices; merging both ways leaves them with the same data', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(desktop, '书');
    await addWords(phone, '再见');
    await rateFirst(desktop, 'recognition', '你好');
    await rateFirst(phone, 'recognition', '谢谢');

    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    unwrap(await phone.repos.backup.merge(await fileOf(desktop)));

    const merged = await dataOf(desktop);
    expect(await dataOf(phone)).toEqual(merged);
    expect(merged.words.map((w) => w.hanzi).sort()).toEqual(['书', '你好', '再见', '谢谢']);
    expect(merged.reviewLogs).toHaveLength(2);
    // Merging again changes nothing.
    const again = unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    expect(again.changes.words).toMatchObject({ added: 0, updated: 0, restored: 0, deleted: 0 });
    expect(await dataOf(desktop)).toEqual(merged);
  });

  it('writes nothing when nothing changes: the snapshot and the session stay', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const file = await fileOf(phone);
    const first = unwrap(await desktop.repos.backup.merge(file));
    const snapshot = await desktop.repos.meta.get('preMerge');
    desktop.deps.clock.advance(HOUR);
    await desktop.repos.review.load('UTC'); // a session after the merge
    const session = await desktop.repos.meta.get('session');

    // The same file again, by mistake.
    const again = unwrap(await desktop.repos.backup.merge(file));

    expect(await desktop.repos.meta.get('preMerge')).toEqual(snapshot);
    expect(await desktop.repos.meta.get('session')).toEqual(session);
    expect(first.applied).toBe(true);
    expect(again.applied).toBe(false);
  });

  it('does not promise an undo it cannot do: invalid local data needs an explicit confirmation', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    // Local data the backup validator rejects (e.g. left by an older bug): a log without its card.
    const [card] = await desktop.db.cards.toArray();
    if (!card) throw new Error('setup');
    await desktop.db.reviewLogs.add(
      makeReviewLog(desktop.deps, { ...card, id: 'ghost' }, { id: 'orphan-log' }),
    );
    const file = await fileOf(phone);
    const before = await dataOf(desktop);

    const refused = await desktop.repos.backup.merge(file);

    expect(refused).toMatchObject({ ok: false, error: { kind: 'undo-unavailable' } });
    expect(await dataOf(desktop)).toEqual(before);
    expect(unwrap(await desktop.repos.backup.previewMerge(file)).undoAvailable).toBe(false);

    const forced = unwrap(await desktop.repos.backup.merge(file, { withoutUndo: true }));
    expect(forced.applied).toBe(true);
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
  });

  it('refuses to hide words the user did not accept in the preview (two tabs)', async () => {
    const { desktop, phone } = await twoDevices();
    // The same word added on both devices (different ids); the desktop copy is newer.
    await addWords(phone, '书');
    desktop.deps.clock.set(T0 + 2 * HOUR);
    await addWords(desktop, '书');
    const file = await fileOf(phone);

    // Tab 1: the preview hides nothing (the newer desktop copy wins and stays active).
    const preview = unwrap(await desktop.repos.backup.previewMerge(file));
    expect(preview.diagnostics.wordsHiddenByDeletedCopy).toEqual([]);
    const accepted = [
      ...preview.diagnostics.studiedWordsDeactivated,
      ...preview.diagnostics.wordsHiddenByDeletedCopy,
    ].map((w) => w.id);

    // Tab 2 (same database): the user deletes the desktop copy of 书.
    const tab2 = createRepositories(desktop.db, desktop.deps);
    desktop.deps.clock.advance(HOUR);
    const mine = (await desktop.db.words.toArray()).find(
      (w) => w.hanzi === '书' && w.id.startsWith('desk'),
    );
    unwrap(await tab2.words.softDelete(mine?.id ?? ''));
    const before = await dataOf(desktop);

    // Tab 1 merges with what was accepted: now the phone's 书 would be hidden by a newer deleted copy.
    const result = await desktop.repos.backup.merge(file, { acceptedHiddenWords: accepted });

    expect(result).toEqual({ ok: false, error: { kind: 'unconfirmed-hiding', hanzi: ['书'] } });
    expect(await dataOf(desktop)).toEqual(before);
    // Accepting it (after a new preview) merges.
    const again = unwrap(await desktop.repos.backup.previewMerge(file));
    const ids = again.diagnostics.wordsHiddenByDeletedCopy.map((w) => w.id);
    expect(ids).toHaveLength(1);
    expect(
      unwrap(await desktop.repos.backup.merge(file, { acceptedHiddenWords: ids })).applied,
    ).toBe(true);
  });

  it('keeps one card per word and kind when both devices generated it, logs of both kept', async () => {
    const { desktop, phone } = await twoDevices();
    // Simulates both devices updating to M5b on their own: each generates its production cards.
    for (const d of [desktop, phone]) {
      await d.db.cards.filter((c) => c.kind === 'production').delete();
    }
    for (const d of [desktop, phone]) {
      await generateMissingCards(d.db, d.deps);
    }
    await rateFirst(desktop, 'recognition', '你好');
    await rateFirst(phone, 'recognition', '你好');
    await rateFirst(desktop, 'production', '你好');
    await rateFirst(phone, 'production', '你好'); // later: the phone's card wins

    const summary = unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    expect(summary.diagnostics.duplicateCardGroups).toBe(2); // 你好 and 谢谢 production

    const active = await desktop.repos.cards.listActive();
    const keys = active.map((c) => `${c.wordId}/${c.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(active).toHaveLength(4);
    expect(await desktop.db.reviewLogs.count()).toBe(4);
    const production = active.find((c) => c.kind === 'production' && c.reps > 0);
    expect(production?.id.startsWith('phone')).toBe(true);
  });

  it('saves a pre-merge snapshot, rebuilds characters, clears the session and keeps other meta', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    await desktop.repos.review.load('UTC'); // starts a session
    await desktop.repos.meta.set('lastExportAt', T0);
    const before = await dataOf(desktop);

    const summary = unwrap(await desktop.repos.backup.merge(await fileOf(phone)));

    expect(await desktop.repos.meta.get('session')).toBeUndefined();
    expect(await desktop.repos.meta.get('lastExportAt')).toBe(T0);
    expect((await desktop.db.characters.toArray()).map((c) => c.hanzi)).toContain('见');
    const snapshot = await desktop.repos.meta.get('preMerge');
    expect(summary.applied).toBe(true);
    expect(snapshot?.takenAt).toBe(desktop.deps.clock.now());
    expect(snapshot?.backup).toMatchObject({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      words: before.words,
      reviewLogs: before.reviewLogs,
    });
  });

  it('generates the cards of merged words that have none (a backup from before M4)', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const file = JSON.parse(await fileOf(phone)) as { cards: unknown[]; reviewLogs: unknown[] };
    const noCards = JSON.stringify({ ...file, cards: [], reviewLogs: [] });
    const summary = unwrap(await desktop.repos.backup.merge(noCards));
    expect(summary.generatedCards).toBe(2);
  });

  it('applies nothing when a write fails (one transaction)', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const before = await dataOf(desktop);
    vi.spyOn(desktop.db.cards, 'bulkPut').mockRejectedValueOnce(new Error('disk error'));

    const result = await desktop.repos.backup.merge(await fileOf(phone));

    expect(result).toMatchObject({ ok: false, error: { kind: 'write-failed' } });
    expect(await dataOf(desktop)).toEqual(before);
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
  });

  it('says the device is full when a bulk write fails on the quota (BulkError)', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const before = await dataOf(desktop);
    vi.spyOn(desktop.db.cards, 'bulkPut').mockRejectedValueOnce(
      new Dexie.BulkError('bulkPut(): 1 of 2 operations failed', {
        1: new DOMException('quota', 'QuotaExceededError'),
      }),
    );

    expect(await desktop.repos.backup.merge(await fileOf(phone))).toEqual({
      ok: false,
      error: { kind: 'storage-full' },
    });
    expect(await dataOf(desktop)).toEqual(before);
  });

  it('applies nothing and says the device is full when the snapshot exceeds the quota', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const before = await dataOf(desktop);
    vi.spyOn(desktop.db.meta, 'put').mockRejectedValueOnce(
      new DOMException('The quota has been exceeded.', 'QuotaExceededError'),
    );

    const result = await desktop.repos.backup.merge(await fileOf(phone));

    expect(result).toEqual({ ok: false, error: { kind: 'storage-full' } });
    expect(await dataOf(desktop)).toEqual(before);
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
  });
});

describe('undo merge', () => {
  it('counts the reviews made since the merge, then restores the pre-merge data', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    const before = await dataOf(desktop);
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    const none = { decks: 0, words: 0, cards: 0, reviews: 0 };
    expect(await desktop.repos.backup.undoInfo()).toEqual({ takenAt: T0, changesSince: none });

    // Changes after the merge: two reviews (each changes its card), and a log added by hand (e.g.
    // by another tab) also counts, whatever its date.
    await rateFirst(desktop, 'recognition', '再见');
    await rateFirst(desktop, 'recognition', '你好');
    const card = (await desktop.repos.cards.listActive())[0];
    if (!card) throw new Error('setup');
    await desktop.db.reviewLogs.add(
      makeReviewLog(desktop.deps, card, { id: 'old', reviewedAt: T0 - HOUR }),
    );
    expect((await desktop.repos.backup.undoInfo())?.changesSince).toEqual({
      ...none,
      cards: 2,
      reviews: 3,
    });

    unwrap(await desktop.repos.backup.undoMerge());

    expect(await dataOf(desktop)).toEqual(before);
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
    expect(await desktop.repos.backup.undoMerge()).toEqual({
      ok: false,
      error: { kind: 'no-snapshot' },
    });
  });

  it('does not count reviews that came with the merge (another device clock ahead)', async () => {
    const { desktop, phone } = await twoDevices();
    phone.deps.clock.set(desktop.deps.clock.now() + 2 * HOUR); // the phone clock runs ahead
    await rateFirst(phone, 'recognition', '你好');
    await rateFirst(phone, 'recognition', '谢谢');
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));

    expect((await desktop.repos.backup.undoInfo())?.changesSince.reviews).toBe(0);
  });

  it('offers the snapshot as a file while it exists', async () => {
    const { desktop, phone } = await twoDevices();
    expect(await desktop.repos.backup.preMergeFile('UTC')).toBeUndefined();
    await addWords(phone, '再见');
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    const file = await desktop.repos.backup.preMergeFile('UTC');
    expect(file?.name).toBe('hanzi-srs-pre-merge-2026-11-01.json');
    expect(unwrap(desktop.repos.backup.preview(file?.json ?? '')).words).toBe(2);
  });

  it('is no longer offered after a restore replaced the data', async () => {
    const { desktop, phone } = await twoDevices();
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    unwrap(await desktop.repos.backup.restore(await fileOf(phone)));
    expect(await desktop.repos.backup.undoInfo()).toBeUndefined();
  });

  it('reports a damaged snapshot instead of restoring it', async () => {
    const { desktop } = await twoDevices();
    await desktop.repos.meta.set('preMerge', {
      takenAt: T0,
      backup: { schemaVersion: 1 },
      after: { decks: [], words: [], cards: [], reviewLogs: [] },
    });
    const before = await dataOf(desktop);
    expect(await desktop.repos.backup.undoMerge()).toMatchObject({
      ok: false,
      error: { kind: 'invalid' },
    });
    expect(await dataOf(desktop)).toEqual(before);
  });

  it('reports a write failure during the undo and keeps the merged data', async () => {
    const { desktop, phone } = await twoDevices();
    await addWords(phone, '再见');
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    const merged = await dataOf(desktop);
    vi.spyOn(desktop.db.words, 'bulkAdd').mockRejectedValueOnce(new Error('disk error'));
    expect(await desktop.repos.backup.undoMerge()).toMatchObject({
      ok: false,
      error: { kind: 'write-failed' },
    });
    expect(await dataOf(desktop)).toEqual(merged);
  });
});

describe('merged card states', () => {
  it('keeps the latest review when the same card was reviewed on both devices', async () => {
    const { desktop, phone } = await twoDevices();
    const card = await rateFirst(desktop, 'recognition', '你好');
    phone.deps.clock.set(T0 + 2 * HOUR);
    await rateFirst(phone, 'recognition', '你好');
    await rateFirst(phone, 'recognition', '你好');
    unwrap(await desktop.repos.backup.merge(await fileOf(phone)));
    const merged = await desktop.db.cards.get(card.id);
    expect(merged?.reps).toBe(2);
    expect(merged?.state).not.toBe(CardState.New);
    expect(await desktop.db.reviewLogs.where('cardId').equals(card.id).count()).toBe(3);
  });
});
