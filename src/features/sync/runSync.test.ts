import { describe, expect, it } from 'vitest';
import { createRepositories } from '../../db/repositories/index.ts';
import { createTestDb } from '../../db/test-utils/testDb.ts';
import { unwrap } from '../../db/test-utils/setup.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { err, ok } from '../../domain/result.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { MAX_SYNC_ROUNDS, runSync, type RemoteCopy, type SyncRemote } from './runSync.ts';

const T0 = Date.UTC(2026, 11, 1, 9);

function device(name: string) {
  const deps = { clock: fakeClock(T0), newId: sequentialIds(name) };
  const { db } = createTestDb();
  return { db, deps, repos: createRepositories(db, deps) };
}
type Device = ReturnType<typeof device>;

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: 'm',
  tags: [],
  provided: { pinyin: false, meaning: true, tags: false },
});

async function addWords(d: Device, ...hanzi: string[]) {
  const [deck] = await d.repos.decks.list();
  const target = deck
    ? ({ kind: 'existing', deckId: deck.id } as const)
    : ({ kind: 'new', name: 'HSK 1' } as const);
  unwrap(await d.repos.imports.commit(target, hanzi.map(candidate), { updateChanged: false }));
}

const hanziOf = async (d: Device) => (await d.db.words.toArray()).map((w) => w.hanzi).sort();

/** An in-memory server with the same compare-and-swap rule as the cloud table. */
function memoryRemote() {
  let copy: RemoteCopy | undefined;
  let pushes = 0;
  /** Runs once between the next pull and its push (another device pushing meanwhile). */
  let beforePush: (() => void) | undefined;
  const remote: SyncRemote = {
    pull: () => Promise.resolve(ok(copy)),
    push: (data, basedOn) => {
      const interleaved = beforePush;
      beforePush = undefined;
      interleaved?.();
      pushes++;
      if ((copy?.version ?? 0) !== basedOn) return Promise.resolve(ok('conflict' as const));
      copy = { data: JSON.parse(JSON.stringify(data)) as unknown, version: basedOn + 1 };
      return Promise.resolve(ok('saved' as const));
    },
  };
  return {
    remote,
    get copy() {
      return copy;
    },
    get pushes() {
      return pushes;
    },
    interleave(fn: () => void) {
      beforePush = fn;
    },
  };
}

describe('runSync', () => {
  it('uploads the first copy, then brings it to another device', async () => {
    const server = memoryRemote();
    const laptop = device('laptop');
    const desktop = device('desktop');
    await addWords(laptop, '你好');

    const first = unwrap(await runSync(laptop.repos.backup, server.remote));
    expect(first).toEqual({ uploaded: true, syncedAt: T0 });
    expect(server.copy?.version).toBe(1);

    const second = unwrap(await runSync(desktop.repos.backup, server.remote));
    expect(second.uploaded).toBe(false);
    expect(second.merge?.changes.words.added).toBe(1);
    expect(await hanziOf(desktop)).toEqual(['你好']);
    expect(await desktop.repos.backup.lastSyncAt()).toBe(T0);
  });

  it('pulls again and merges when another device pushed in between', async () => {
    const server = memoryRemote();
    const laptop = device('laptop');
    const desktop = device('desktop');
    await addWords(laptop, '你好');
    await addWords(desktop, '书');
    const otherCopy = unwrap(await desktop.repos.backup.syncMerge(undefined)).upload;
    server.interleave(() => {
      void server.remote.push(otherCopy, 0);
    });

    const result = unwrap(await runSync(laptop.repos.backup, server.remote));

    expect(result.uploaded).toBe(true);
    expect(server.copy?.version).toBe(2);
    expect(await hanziOf(laptop)).toEqual(['书', '你好']);
    const words = (server.copy?.data as { words: { hanzi: string }[] }).words;
    expect(words.map((w) => w.hanzi).sort()).toEqual(['书', '你好']);
  });

  it('gives up as busy when every push loses', async () => {
    const d = device('a');
    await addWords(d, '你好');
    const remote: SyncRemote = {
      pull: () => Promise.resolve(ok(undefined)),
      push: () => Promise.resolve(ok('conflict' as const)),
    };
    expect(await runSync(d.repos.backup, remote)).toEqual(err({ kind: 'busy' }));
    expect(await d.repos.backup.lastSyncAt()).toBeUndefined();
    expect(MAX_SYNC_ROUNDS).toBeGreaterThan(1);
  });

  it('reports pull and push failures without marking the device as synced', async () => {
    const d = device('a');
    await addWords(d, '你好');
    const offline: SyncRemote = {
      pull: () => Promise.resolve(err({ kind: 'offline' as const })),
      push: () => Promise.resolve(ok('saved' as const)),
    };
    expect(await runSync(d.repos.backup, offline)).toEqual(
      err({ kind: 'remote', error: { kind: 'offline' } }),
    );
    const failing: SyncRemote = {
      pull: () => Promise.resolve(ok(undefined)),
      push: () => Promise.resolve(err({ kind: 'server' as const, message: 'boom' })),
    };
    expect(await runSync(d.repos.backup, failing)).toEqual(
      err({ kind: 'remote', error: { kind: 'server', message: 'boom' } }),
    );
    expect(await d.repos.backup.lastSyncAt()).toBeUndefined();
  });

  it('reports a damaged server copy as a local error', async () => {
    const d = device('a');
    const remote: SyncRemote = {
      pull: () => Promise.resolve(ok({ data: { nope: true }, version: 1 })),
      push: () => Promise.resolve(ok('saved' as const)),
    };
    const result = await runSync(d.repos.backup, remote);
    expect(result.ok ? undefined : result.error.kind).toBe('local');
  });
});
