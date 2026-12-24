import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { err, ok } from '../../domain/result.ts';
import type { SyncAccount, SyncConnection } from '../../platform/supabaseSync.ts';
import { describeOutcome, describeSyncError, formatSyncTime } from './messages.ts';
import type { RemoteCopy, SyncLocal, SyncRemote } from './runSync.ts';
import SyncScreen from './SyncScreen.tsx';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: 'm',
  tags: [],
  provided: { pinyin: false, meaning: true, tags: false },
});

async function addWords(repos: Repositories, hanzi: string[]) {
  const [deck] = await repos.decks.list();
  const target = deck
    ? ({ kind: 'existing', deckId: deck.id } as const)
    : ({ kind: 'new', name: 'HSK 1' } as const);
  unwrap(await repos.imports.commit(target, hanzi.map(candidate), { updateChanged: false }));
}

function fakeAccount(signedIn?: string): SyncAccount {
  let current = signedIn;
  return {
    email: () => Promise.resolve(current),
    signIn: (email, password) => {
      if (password !== 'secret') return Promise.resolve(err('Wrong email or password.'));
      current = email;
      return Promise.resolve(ok(email));
    },
    signOut: () => {
      current = undefined;
      return Promise.resolve();
    },
  };
}

function memoryRemote(initial?: RemoteCopy) {
  let copy = initial;
  const remote: SyncRemote = {
    pull: () => Promise.resolve(ok(copy)),
    push: (data, basedOn) => {
      copy = { data: JSON.parse(JSON.stringify(data)) as unknown, version: basedOn + 1 };
      return Promise.resolve(ok('saved' as const));
    },
  };
  return {
    remote,
    get copy() {
      return copy;
    },
  };
}

function renderScreen(connection: SyncConnection | (() => Promise<SyncConnection>)) {
  const ctx = setupRepos();
  const connect = typeof connection === 'function' ? connection : () => Promise.resolve(connection);
  const onClose = vi.fn();
  render(
    <SyncScreen backup={ctx.repos.backup} connect={connect} timeZone="UTC" onClose={onClose} />,
  );
  return { ...ctx, onClose, user: userEvent.setup() };
}

describe('SyncScreen', () => {
  it('signs in, then the first sync uploads this device and shows the time', async () => {
    const server = memoryRemote();
    const { repos, user } = renderScreen({ account: fakeAccount(), remote: server.remote });
    await addWords(repos, ['你好']);

    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong email or password.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('me@example.com')).toBeInTheDocument();
    expect(screen.getByText(/Last synced on this device: never/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(
      await screen.findByText('Synced. Your changes on this device are saved in the cloud.'),
    ).toBeInTheDocument();
    expect(server.copy?.version).toBe(1);
    expect(screen.queryByText(/never/)).not.toBeInTheDocument();
  });

  it('brings words from the other devices and says how many', async () => {
    const other = setupRepos();
    await addWords(other.repos, ['你好', '谢谢']);
    const data = unwrap(await other.repos.backup.syncMerge(undefined)).upload;
    const server = memoryRemote({ data, version: 4 });
    const { db, user } = renderScreen({
      account: fakeAccount('me@example.com'),
      remote: server.remote,
    });

    await user.click(await screen.findByRole('button', { name: 'Sync now' }));

    expect(
      await screen.findByText('Synced. From your other devices: 2 new words.'),
    ).toBeInTheDocument();
    expect(await db.words.count()).toBe(2);
    expect(server.copy?.version).toBe(4); // nothing new to upload
  });

  it('asks before hiding words, and syncs once confirmed', async () => {
    const pull = vi.fn<SyncRemote['pull']>().mockResolvedValue(ok({ data: {}, version: 1 }));
    const remote: SyncRemote = { pull, push: vi.fn() };
    const words = [{ id: 'w-1', hanzi: '书' }];
    const ctx = setupRepos();
    const syncMerge = vi
      .fn<SyncLocal['syncMerge']>()
      .mockResolvedValueOnce(err({ kind: 'needs-confirmation', words }))
      .mockResolvedValueOnce(ok({}));
    const backup = { ...ctx.repos.backup, syncMerge };
    render(
      <SyncScreen
        backup={backup}
        connect={() => Promise.resolve({ account: fakeAccount('me@example.com'), remote })}
        timeZone="UTC"
        onClose={vi.fn()}
      />,
    );
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/would hide 1 word on this device: 书/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sync and hide this word' }));

    expect(
      await screen.findByText('Synced. Everything was already up to date.'),
    ).toBeInTheDocument();
    expect(syncMerge).toHaveBeenLastCalledWith({}, { acceptedHiddenWords: ['w-1'] });
  });

  it('goes back to the sign-in form when the session expired', async () => {
    const remote: SyncRemote = {
      pull: () => Promise.resolve(err({ kind: 'signed-out' as const })),
      push: vi.fn(),
    };
    const { user } = renderScreen({ account: fakeAccount('me@example.com'), remote });
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/session has expired/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs out on this device only', async () => {
    const { user } = renderScreen({
      account: fakeAccount('me@example.com'),
      remote: memoryRemote().remote,
    });
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText(/Signed out on this device/)).toBeInTheDocument();
  });

  it('says so when the sync code cannot load (offline first open)', async () => {
    renderScreen(() => Promise.reject(new Error('chunk failed')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sync could not start');
  });
});

describe('sync messages', () => {
  it('describes every error', () => {
    expect(describeSyncError({ kind: 'busy' })).toMatch(/same time/);
    expect(describeSyncError({ kind: 'remote', error: { kind: 'offline' } })).toMatch(/offline/);
    expect(describeSyncError({ kind: 'remote', error: { kind: 'server', message: 'x' } })).toMatch(
      /\(x\)/,
    );
    expect(describeSyncError({ kind: 'local', error: { kind: 'storage-full' } })).toMatch(
      /^The copy in the cloud could not be used: /,
    );
  });

  it('lists what came in', () => {
    const changes = {
      decks: { added: 0, updated: 0, restored: 0, deleted: 0, unchanged: 1 },
      words: { added: 1, updated: 2, restored: 0, deleted: 0, unchanged: 0 },
      cards: { added: 0, updated: 0, restored: 0, deleted: 0, unchanged: 0 },
      reviewLogsAdded: 1,
    };
    const merge = {
      applied: true,
      changes,
      diagnostics: {
        cascadeDeletedWords: 0,
        duplicateWordGroups: 0,
        duplicateCardGroups: 0,
        cardsReviewedOnBoth: 0,
        studiedWordsDeactivated: [],
        wordsHiddenByDeletedCopy: [],
      },
      generatedCards: 0,
    };
    expect(describeOutcome({ merge, uploaded: true, syncedAt: 0 })).toBe(
      'Synced. From your other devices: 1 new word, 2 changed words, 1 review. Your changes on this device are saved in the cloud.',
    );
    const deletionsOnly = {
      ...merge,
      changes: {
        ...changes,
        words: { ...changes.words, added: 0, updated: 0 },
        reviewLogsAdded: 0,
      },
    };
    expect(describeOutcome({ merge: deletionsOnly, uploaded: false, syncedAt: 0 })).toBe(
      'Synced. Updated with the changes from your other devices.',
    );
  });

  it('formats the time in the app time zone', () => {
    expect(formatSyncTime(Date.UTC(2026, 11, 14, 9, 5), 'Asia/Shanghai')).toBe(
      '14 Dec 2026, 17:05',
    );
  });
});

describe('SyncScreen — actions that throw', () => {
  async function fillIn(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
  }

  it('sign-in: shows an alert and is not stuck busy', async () => {
    const account = fakeAccount();
    account.signIn = () => Promise.reject(new Error('Failed to fetch'));
    const { user } = renderScreen({ account, remote: memoryRemote().remote });
    await fillIn(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Signing in failed');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('sign-out: stays signed in with an alert', async () => {
    const account = fakeAccount('me@example.com');
    account.signOut = () => Promise.reject(new Error('Failed to fetch'));
    const { user } = renderScreen({ account, remote: memoryRemote().remote });
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Signing out failed');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(screen.getByText('me@example.com')).toBeInTheDocument();
  });

  it('sync: shows an alert, is not stuck busy, and the next try clears it', async () => {
    const server = memoryRemote();
    let fail = true;
    const remote: SyncRemote = {
      ...server.remote,
      pull: () => (fail ? Promise.reject(new Error('Failed to fetch')) : server.remote.pull()),
    };
    const { user } = renderScreen({ account: fakeAccount('me@example.com'), remote });
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Sync failed unexpectedly');
    expect(screen.queryByText('Syncing…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeEnabled();

    fail = false;
    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});
