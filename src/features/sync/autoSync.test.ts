import { describe, expect, it, vi } from 'vitest';
import { setupRepos } from '../../db/test-utils/setup.ts';
import { err, ok } from '../../domain/result.ts';
import type { SyncAccount, SyncConnection } from '../../platform/supabaseSync.ts';
import { createAutoSync, FOREGROUND_INTERVAL_MS } from './autoSync.ts';
import { describeAutoSyncStatus } from './messages.ts';
import type { SyncRemote } from './runSync.ts';

const account = (email?: string): SyncAccount => ({
  email: () => Promise.resolve(email),
  signIn: vi.fn(),
  signOut: vi.fn(),
});

function memoryRemote(): SyncRemote {
  return {
    pull: () => Promise.resolve(ok(undefined)),
    push: () => Promise.resolve(ok('saved' as const)),
  };
}

function setup(connection: SyncConnection | (() => Promise<SyncConnection>)) {
  const ctx = setupRepos();
  const connect = typeof connection === 'function' ? connection : () => Promise.resolve(connection);
  const auto = createAutoSync({ local: ctx.repos.backup, connect, clock: ctx.deps.clock });
  return { ...ctx, auto };
}

describe('createAutoSync', () => {
  it('does nothing when this device is not signed in', async () => {
    const remote = { pull: vi.fn(), push: vi.fn() };
    const onStart = vi.fn();
    const { auto } = setup({ account: account(), remote });
    expect(await auto.run('start', onStart)).toBeUndefined();
    expect(remote.pull).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('syncs when signed in and reports the time and whether data changed', async () => {
    const { auto, deps } = setup({ account: account('me@example.com'), remote: memoryRemote() });
    const onStart = vi.fn();
    expect(await auto.run('start', onStart)).toEqual({
      kind: 'synced',
      at: deps.clock.now(),
      changed: false,
    });
    expect(onStart).toHaveBeenCalledOnce();
  });

  it('syncs again from the background only after a while; reviews always sync', async () => {
    const pull = vi.fn<SyncRemote['pull']>(() => Promise.resolve(ok(undefined)));
    const { auto, deps } = setup({
      account: account('me@example.com'),
      remote: { pull, push: vi.fn() },
    });
    await auto.run('start');
    expect(await auto.run('foreground')).toBeUndefined();
    expect(await auto.run('review-done')).toMatchObject({ kind: 'synced' });
    deps.clock.advance(FOREGROUND_INTERVAL_MS);
    expect(await auto.run('foreground')).toMatchObject({ kind: 'synced' });
    expect(pull).toHaveBeenCalledTimes(3);
  });

  it('never runs two syncs at once', async () => {
    let release = () => {};
    const pull = vi.fn<SyncRemote['pull']>(
      () =>
        new Promise((resolve) => {
          release = () => {
            resolve(ok(undefined));
          };
        }),
    );
    const { auto } = setup({ account: account('me@example.com'), remote: { pull, push: vi.fn() } });
    const first = auto.run('start');
    await vi.waitFor(() => {
      expect(pull).toHaveBeenCalledOnce();
    });
    expect(await auto.run('review-done')).toBeUndefined();
    release();
    expect(await first).toMatchObject({ kind: 'synced' });
  });

  it('maps failures to offline, attention or silence', async () => {
    const offline = setup({
      account: account('me@example.com'),
      remote: { pull: () => Promise.resolve(err({ kind: 'offline' as const })), push: vi.fn() },
    });
    expect(await offline.auto.run('start')).toEqual({ kind: 'offline' });

    const expired = setup({
      account: account('me@example.com'),
      remote: { pull: () => Promise.resolve(err({ kind: 'signed-out' as const })), push: vi.fn() },
    });
    expect(await expired.auto.run('start')).toEqual({ kind: 'attention' });

    const unloadable = setup(() => Promise.reject(new Error('chunk')));
    expect(await unloadable.auto.run('start')).toEqual({ kind: 'offline' });
  });

  it('stays quiet when another device keeps winning the race', async () => {
    const { auto, repos } = setup({
      account: account('me@example.com'),
      remote: {
        pull: () => Promise.resolve(ok(undefined)),
        push: () => Promise.resolve(ok('conflict' as const)),
      },
    });
    await repos.imports.commit(
      { kind: 'new', name: 'HSK 1' },
      [
        {
          hanzi: '你好',
          pinyin: '',
          meaning: 'hello',
          tags: [],
          provided: { pinyin: false, meaning: true, tags: false },
        },
      ],
      { updateChanged: false },
    );
    expect(await auto.run('start')).toBeUndefined();
  });
});

describe('describeAutoSyncStatus', () => {
  it('gives a short line for each status', () => {
    const at = Date.UTC(2026, 11, 14, 9, 5);
    expect(describeAutoSyncStatus({ kind: 'idle' }, 'UTC')).toBe('');
    expect(describeAutoSyncStatus({ kind: 'syncing' }, 'UTC')).toBe('Syncing…');
    expect(describeAutoSyncStatus({ kind: 'synced', at, changed: true }, 'Asia/Shanghai')).toBe(
      'Synced 17:05',
    );
    expect(describeAutoSyncStatus({ kind: 'offline' }, 'UTC')).toMatch(/Offline/);
    expect(describeAutoSyncStatus({ kind: 'attention' }, 'UTC')).toBe('Needs attention');
  });
});
