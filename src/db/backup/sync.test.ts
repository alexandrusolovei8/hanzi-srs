import { describe, expect, it } from 'vitest';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { createRepositories } from '../repositories/index.ts';
import { createTestDb } from '../test-utils/testDb.ts';
import { unwrap } from '../test-utils/setup.ts';
import { exportBackup } from './backup.ts';

const T0 = Date.UTC(2026, 11, 1, 9);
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

/** The user data of a device, without the export time. */
async function dataOf(d: Device) {
  const { exportedAt, ...rest } = await exportBackup(d.db, d.deps.clock);
  return rest;
}

const activeHanzi = async (d: Device) =>
  (await d.db.words.toArray())
    .filter((w) => w.deletedAt === undefined)
    .map((w) => w.hanzi)
    .sort();

/** A server that keeps the last uploaded copy, like the cloud table does. */
function server() {
  let copy: unknown;
  return {
    get copy() {
      return copy;
    },
    /** Pull, merge, upload if needed: the sync steps without the network. */
    async sync(d: Device) {
      const result = unwrap(await d.repos.backup.syncMerge(copy));
      if (result.upload) copy = JSON.parse(JSON.stringify(result.upload));
      return result;
    },
  };
}

describe('syncMerge', () => {
  it('uploads nothing from an empty device when the server has no copy', async () => {
    const d = device('a');
    expect(unwrap(await d.repos.backup.syncMerge(undefined))).toEqual({});
  });

  it('uploads all device data when the server has no copy yet', async () => {
    const d = device('a');
    await addWords(d, '你好');
    const result = unwrap(await d.repos.backup.syncMerge(undefined));
    expect(result.merge).toBeUndefined();
    expect(result.upload).toMatchObject(await dataOf(d));
  });

  it('brings the other devices in, and uploads only when the server lacks something', async () => {
    const cloud = server();
    const laptop = device('laptop');
    const desktop = device('desktop', T0 + HOUR);
    await addWords(laptop, '你好', '谢谢');
    await cloud.sync(laptop);

    // The desktop has nothing of its own: it takes the server copy and uploads nothing.
    const first = await cloud.sync(desktop);
    expect(first.merge?.applied).toBe(true);
    expect(first.merge?.changes.words.added).toBe(2);
    expect(first.upload).toBeUndefined();
    expect(await activeHanzi(desktop)).toEqual(['你好', '谢谢']);

    // A word added on the desktop goes up, then down to the laptop.
    await addWords(desktop, '再见');
    expect((await cloud.sync(desktop)).upload).toBeDefined();
    await cloud.sync(laptop);
    expect(await dataOf(laptop)).toEqual(await dataOf(desktop));

    // In step: syncing again changes and uploads nothing.
    const again = await cloud.sync(laptop);
    expect(again.merge?.applied).toBe(false);
    expect(again.upload).toBeUndefined();
  });

  it('keeps the changes of both devices when they changed different things offline', async () => {
    const cloud = server();
    const laptop = device('laptop');
    const desktop = device('desktop');
    await addWords(laptop, '你好');
    await cloud.sync(laptop);
    await cloud.sync(desktop);

    laptop.deps.clock.advance(HOUR);
    await addWords(laptop, '书');
    desktop.deps.clock.advance(2 * HOUR);
    await addWords(desktop, '笔');
    await cloud.sync(laptop);
    await cloud.sync(desktop); // merges the laptop's 书 and uploads its own 笔
    await cloud.sync(laptop);

    expect(await activeHanzi(laptop)).toEqual(['书', '你好', '笔']);
    expect(await dataOf(laptop)).toEqual(await dataOf(desktop));
  });

  it('rejects a damaged server copy and writes nothing', async () => {
    const d = device('a');
    await addWords(d, '你好');
    const before = await dataOf(d);
    const result = await d.repos.backup.syncMerge({ schemaVersion: 1, words: 'nope' });
    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.error.kind).toBe('invalid');
    expect(await dataOf(d)).toEqual(before);
  });

  it('asks before hiding a word, and merges once the user accepts it', async () => {
    const cloud = server();
    const laptop = device('laptop');
    const desktop = device('desktop');
    await addWords(laptop, '你好');
    await cloud.sync(laptop);
    await cloud.sync(desktop);
    // The same word added on both devices (different ids); the desktop copy is newer and deleted.
    laptop.deps.clock.advance(HOUR);
    await addWords(laptop, '书');
    await cloud.sync(laptop);
    desktop.deps.clock.advance(2 * HOUR);
    await addWords(desktop, '书');
    const mine = (await desktop.db.words.toArray()).find((w) => w.hanzi === '书');
    desktop.deps.clock.advance(HOUR);
    unwrap(await desktop.repos.words.softDelete(mine?.id ?? ''));
    const before = await dataOf(desktop);

    const asked = await desktop.repos.backup.syncMerge(cloud.copy);

    expect(asked.ok).toBe(false);
    const words = !asked.ok && asked.error.kind === 'needs-confirmation' ? asked.error.words : [];
    expect(words.map((w) => w.hanzi)).toEqual(['书']);
    expect(await dataOf(desktop)).toEqual(before);

    const accepted = unwrap(
      await desktop.repos.backup.syncMerge(cloud.copy, {
        acceptedHiddenWords: words.map((w) => w.id),
      }),
    );
    expect(accepted.merge?.applied).toBe(true);
    expect(await activeHanzi(desktop)).toEqual(['你好']);
  });

  it('remembers when this device last synced', async () => {
    const d = device('a');
    expect(await d.repos.backup.lastSyncAt()).toBeUndefined();
    d.deps.clock.set(T0 + HOUR);
    expect(await d.repos.backup.markSynced()).toBe(T0 + HOUR);
    expect(await d.repos.backup.lastSyncAt()).toBe(T0 + HOUR);
  });
});
