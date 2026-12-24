import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App.tsx';
import { createTsFsrsSchedulerFactory } from './domain/fsrs/tsFsrsScheduler.ts';
import type { ImportCandidate } from './domain/importCandidate.ts';
import type { SchedulerFactory } from './domain/scheduler.ts';
import type { Repositories } from './db/repositories/index.ts';
import { setupRepos, unwrap } from './db/test-utils/setup.ts';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

async function importWords(repos: Repositories, ...hanzi: string[]) {
  unwrap(
    await repos.imports.commit({ kind: 'new', name: 'HSK 1' }, hanzi.map(candidate), {
      updateChanged: false,
    }),
  );
}

function renderApp(ctx: ReturnType<typeof setupRepos>) {
  const persistStorage = vi.fn(() => Promise.resolve(true));
  const prefetchStrokes = vi.fn<(characters: readonly string[]) => Promise<void>>(() =>
    Promise.resolve(),
  );
  render(
    <App
      repos={ctx.repos}
      prefetchStrokes={prefetchStrokes}
      clock={ctx.deps.clock}
      timeZone="UTC"
      persistStorage={persistStorage}
      share={() => Promise.resolve('shared')}
      reviewTimings={{ tapGuardMs: 0 }}
      loadLicenses={() => Promise.resolve('dexie 4.4.7 · License: Apache-2.0')}
    />,
  );
  return { persistStorage, prefetchStrokes, user: userEvent.setup() };
}

const home = () => screen.findByRole('heading', { level: 1, name: 'Hanzi SRS' });

/** Reveals the current card and rates it once the buttons are enabled. */
async function rate(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(await screen.findByRole('button', { name: 'Show answer' }));
  const button = screen.getByRole('button', { name: label });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  await user.click(button);
}

describe('App startup', () => {
  it('welcomes the user on an empty database', async () => {
    const { persistStorage } = renderApp(setupRepos());
    expect(await home()).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /^Welcome/u })).toBeInTheDocument();
    expect(await screen.findByText('Last backup: never')).toBeInTheDocument();
    expect(persistStorage).toHaveBeenCalledOnce();
  });

  it('warms the stroke-data cache with the characters of the words', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好', '好');
    const { prefetchStrokes } = renderApp(ctx);
    await home();
    await waitFor(() => {
      expect(prefetchStrokes).toHaveBeenCalledTimes(1);
    });
    expect([...(prefetchStrokes.mock.calls[0]?.[0] ?? [])].sort()).toEqual(['你', '好'].sort());
  });

  it('creates the missing cards before computing what is due', async () => {
    const ctx = setupRepos();
    const deck = unwrap(await ctx.repos.decks.create('Old deck'));
    // Words saved without cards (as before M4).
    for (const hanzi of ['你好', '谢谢']) {
      unwrap(
        await ctx.repos.words.add({
          deckId: deck.id,
          hanzi,
          pinyin: '',
          meaning: '',
          meaningSource: 'user',
          tags: [],
        }),
      );
    }
    expect(await ctx.db.cards.count()).toBe(0);

    renderApp(ctx);
    // Production cards wait until the recognition card has left New, so only 2 are due.
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(await ctx.db.cards.count()).toBe(4);
  });
});

describe('App navigation', () => {
  it('opens the lazily loaded import screen and returns home', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Import words' }));
    expect(await screen.findByRole('heading', { name: 'Import words' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(await home()).toBeInTheDocument();
  });

  it('opens the restore screen and returns home', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: /^Backup/u }));
    await user.click(await screen.findByRole('button', { name: 'Restore backup…' }));
    expect(await screen.findByRole('heading', { name: 'Restore backup' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
  });

  it('opens the merge screen and returns home', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: /^Backup/u }));
    await user.click(await screen.findByRole('button', { name: 'Merge backup…' }));
    expect(await screen.findByRole('heading', { name: 'Merge backup' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
  });

  it('opens free practice and returns home', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Free practice' }));
    expect(await screen.findByRole('heading', { name: 'Practice' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Recognition' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
    expect(await screen.findByText('1 card due')).toBeInTheDocument(); // nothing changed
  });

  it('opens the exam exercises and returns home', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Exam exercises' }));
    expect(await screen.findByRole('heading', { name: 'Exercises' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /连线/ })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
  });

  it('has no Sync button when the build has no sync settings', async () => {
    renderApp(setupRepos());
    await home();
    expect(screen.queryByRole('button', { name: /^Sync\b/ })).not.toBeInTheDocument();
  });

  it('opens Sync and returns home, connecting once per app', async () => {
    const ctx = setupRepos();
    const account = {
      email: () => Promise.resolve('me@example.com'),
      signIn: vi.fn(),
      signOut: vi.fn(),
    };
    const remote = { pull: vi.fn(), push: vi.fn() };
    const connectSync = vi.fn(() => Promise.resolve({ account, remote }));
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        syncConfig={{ url: 'https://x.supabase.co', publishableKey: 'k' }}
        connectSync={connectSync}
      />,
    );
    const user = userEvent.setup();
    for (let visit = 0; visit < 2; visit++) {
      await user.click(await screen.findByRole('button', { name: /^Sync\b/ }));
      expect(await screen.findByText('me@example.com')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '‹ Home' }));
      expect(await home()).toBeInTheDocument();
    }
    expect(connectSync).toHaveBeenCalledTimes(1);
  });

  it('syncs by itself on start and after a review, and home shows what came in', async () => {
    const other = setupRepos();
    await importWords(other.repos, '你好', '谢谢');
    let copy: { data: unknown; version: number } | undefined = {
      data: unwrap(await other.repos.backup.syncMerge(undefined)).upload,
      version: 1,
    };
    const pull = vi.fn(() => Promise.resolve({ ok: true as const, value: copy }));
    const push = vi.fn((data: unknown, basedOn: number) => {
      copy = { data, version: basedOn + 1 };
      return Promise.resolve({ ok: true as const, value: 'saved' as const });
    });
    const account = {
      email: () => Promise.resolve('me@example.com'),
      signIn: vi.fn(),
      signOut: vi.fn(),
    };
    const ctx = setupRepos();
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        reviewTimings={{ tapGuardMs: 0 }}
        syncConfig={{ url: 'https://x.supabase.co', publishableKey: 'k' }}
        connectSync={() => Promise.resolve({ account, remote: { pull, push } })}
      />,
    );
    const user = userEvent.setup();

    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(await screen.findByText(/^Synced \d\d:\d\d$/)).toBeInTheDocument();
    expect(pull).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await screen.findByText('谢谢');
    await user.click(screen.getByRole('button', { name: '‹ Home' }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledOnce();
    });
    expect(copy).toMatchObject({ version: 2 });
  });

  it('shows the sync status inside the Sync button, amber when it needs attention', async () => {
    const ctx = setupRepos();
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        syncConfig={{ url: 'https://x.supabase.co', publishableKey: 'k' }}
        connectSync={() =>
          Promise.resolve({
            account: {
              email: () => Promise.resolve('me@example.com'),
              signIn: vi.fn(),
              signOut: vi.fn(),
            },
            remote: {
              pull: () =>
                Promise.resolve({ ok: false as const, error: { kind: 'signed-out' as const } }),
              push: vi.fn(),
            },
          })
        }
      />,
    );
    const button = await screen.findByRole('button', { name: /^Sync,? *Needs attention$/ });
    expect(button).toHaveClass('text-ochre');
  });

  it('shows no sync status when this device is not signed in', async () => {
    const ctx = setupRepos();
    const pull = vi.fn();
    const email = vi.fn(() => Promise.resolve(undefined));
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        syncConfig={{ url: 'https://x.supabase.co', publishableKey: 'k' }}
        connectSync={() =>
          Promise.resolve({
            account: {
              email,
              signIn: vi.fn(),
              signOut: vi.fn(),
            },
            remote: { pull, push: vi.fn() },
          })
        }
      />,
    );
    expect(await screen.findByRole('button', { name: /^Sync\b/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(email).toHaveBeenCalled();
    });
    expect(screen.queryByText(/Synced|Syncing|Offline|Needs attention/)).not.toBeInTheDocument();
    expect(pull).not.toHaveBeenCalled();
  });

  it('opens Settings from home and returns home', async () => {
    // SPEC §5 Settings: "Settings screen, opened from home".
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Saved on this device only — not in backups. Use the same values on every device.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^‹/u }));
    expect(await home()).toBeInTheDocument();
  });

  it('opens the open-source licences from Settings and returns to Settings', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Open-source licences' }));
    expect(
      await screen.findByRole('heading', { name: 'Open-source licences' }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText('Licence texts')).toHaveTextContent('dexie 4.4.7');
    await user.click(screen.getByRole('button', { name: '‹ Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });

  it('leaving Settings reloads home with the new values', async () => {
    // SPEC §5 Settings: "Changes apply from the next queue load (leaving Settings reloads the
    // screens)".
    const ctx = setupRepos();
    await importWords(ctx.repos, '一', '二', '三');
    const { user } = renderApp(ctx);
    expect(await screen.findByText('3 cards due')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const field = await screen.findByLabelText(/New cards per day/u);
    await user.clear(field);
    await user.type(field, '1');
    await user.keyboard('{Enter}');
    await waitFor(async () => {
      expect((await ctx.repos.settings.get()).newPerDay).toBe(1);
    });

    expect(await home()).toBeInTheDocument();
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
  });

  it('opens review and returns home', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    // No new cards: there is a word, but nothing to review.
    unwrap(
      await ctx.repos.settings.save({
        desiredRetention: 90,
        newPerDay: 0,
        maxReviewsPerDay: 200,
        cutoffHour: 4,
      }),
    );
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    expect(
      await screen.findByRole('heading', { name: 'Nothing to review right now' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
  });
});

describe('App review flow', () => {
  it('home recomputes what is due every time it is shown', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好', '谢谢');
    const { user } = renderApp(ctx);
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(screen.getByText('2 new, 0 learning, 0 to review')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await screen.findByText('谢谢');
    await user.click(screen.getByRole('button', { name: '‹ Home' }));

    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue review' })).toBeInTheDocument();
  });

  it('leaving review mid-session and coming back keeps the same session', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好', '谢谢');
    const { user } = renderApp(ctx);

    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await screen.findByText('谢谢');
    const session = await ctx.repos.meta.get('session');
    expect(session).toBeDefined();

    ctx.deps.clock.advance(5 * 60_000);
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    await user.click(await screen.findByRole('button', { name: 'Continue review' }));
    expect(await screen.findByText('谢谢')).toBeInTheDocument(); // same place in the queue
    await rate(user, 'Easy');

    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    const summary = within(screen.getByLabelText('Session summary'));
    expect(summary.getByText('Cards').nextElementSibling).toHaveTextContent('2');
    expect(await ctx.repos.meta.get('session')).toEqual(session);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
    expect(await ctx.repos.meta.get('session')).toBeUndefined();
  });

  it('leaving a finished session with the back button ends it, like "Done"', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await screen.findByRole('heading', { name: 'Session complete' });

    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
    expect(await ctx.repos.meta.get('session')).toBeUndefined();
  });

  it('home recomputes when the app comes back to the foreground (e.g. the next day)', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument();

    ctx.deps.clock.advance(60 * 24 * 60 * 60_000); // the card is long due
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
  });

  it('reviews only the topic chosen on the home screen', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    unwrap(
      await ctx.repos.imports.commit({ kind: 'new', name: 'Food' }, [candidate('米')], {
        updateChanged: false,
      }),
    );
    const { user } = renderApp(ctx);
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();

    await user.click(await screen.findByText('Topic'));
    await user.click(screen.getByRole('checkbox', { name: 'Food' }));
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start review' }));
    expect(await screen.findByText('Topic: Food')).toBeInTheDocument();
    await rate(user, 'Easy');
    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.queryByText('你好')).not.toBeInTheDocument();
  });

  it('reviews with the desired retention from Settings', async () => {
    // SPEC §5 FSRS alignment: "Desired retention from Settings (default 0.90)".
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    unwrap(
      await ctx.repos.settings.save({
        desiredRetention: 85,
        newPerDay: 20,
        maxReviewsPerDay: 200,
        cutoffHour: 4,
      }),
    );
    const real = createTsFsrsSchedulerFactory();
    const schedulerFactory = vi.fn<SchedulerFactory>((settings) => real(settings));
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        schedulerFactory={schedulerFactory}
        reviewTimings={{ tapGuardMs: 0 }}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await waitFor(() => {
      expect(schedulerFactory).toHaveBeenCalledWith(
        expect.objectContaining({ desiredRetention: expect.closeTo(0.85, 10) as number }),
      );
    });
  });

  it('records a backup export from the backup screen and shows it on home', async () => {
    const ctx = setupRepos();
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: /^Backup/u }));
    expect(await screen.findByRole('heading', { name: 'Backup' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export backup' }));
    expect(await screen.findByText('Backup saved.')).toBeInTheDocument();
    expect(screen.getByText('today')).toBeInTheDocument();
    expect(await ctx.repos.backup.lastExportAt()).toBe(ctx.deps.clock.now());
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await screen.findByText('Last backup: today')).toBeInTheDocument();
  });
});

describe('App — undo window (SPEC §5 "Review session")', () => {
  it('leaving review with Back saves the pending rating, and home counts it', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '一', '二');
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        reviewTimings={{ tapGuardMs: 0, undoWindowMs: 60 * 60_000 }}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await user.click(await screen.findByRole('button', { name: 'Show answer' }));
    await user.click(await screen.findByRole('button', { name: 'Easy' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(await ctx.db.reviewLogs.count()).toBe(0);

    await user.click(screen.getByRole('button', { name: /^‹/u }));
    expect(await home()).toBeInTheDocument();
    expect(await ctx.db.reviewLogs.count()).toBe(1);
    expect(
      await screen.findByText('Reviewed today: 1 card · 1 rating (all decks)'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a failed save retried successfully reaches home without the failure notice', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '一', '二');
    vi.spyOn(ctx.repos.review, 'commit').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'write-failed', message: 'QuotaExceededError' },
    });
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        reviewTimings={{ tapGuardMs: 0, undoWindowMs: 60 * 60_000 }}
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await rate(user, 'Easy');
    await screen.findByRole('button', { name: 'Undo' });
    await user.click(screen.getByRole('button', { name: /^‹/u })); // Back: the save fails
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(async () => {
      expect(await ctx.db.reviewLogs.count()).toBe(1);
    });
    await user.click(screen.getByRole('button', { name: /^‹/u }));
    expect(await home()).toBeInTheDocument();
    expect(
      await screen.findByText('Reviewed today: 1 card · 1 rating (all decks)'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Your last rating could not be saved.')).toBeNull();
  });

  it('uses the real timings when none are given: the rating is saved 5 seconds after the tap', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const ctx = setupRepos();
      await importWords(ctx.repos, '一', '二');
      render(
        <App
          repos={ctx.repos}
          clock={ctx.deps.clock}
          timeZone="UTC"
          persistStorage={() => Promise.resolve(true)}
          prefetchStrokes={() => Promise.resolve()}
        />,
      );
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      await user.click(await screen.findByRole('button', { name: 'Start review' }));
      const show = await screen.findByRole('button', { name: 'Show answer' });
      await waitFor(() => {
        expect(show).not.toHaveAttribute('aria-disabled'); // the 400 ms guard is on
      });
      await rate(user, 'Easy');
      expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(4800));
      expect(await ctx.db.reviewLogs.count()).toBe(0);
      await act(() => vi.advanceTimersByTimeAsync(400));
      await waitFor(async () => {
        expect(await ctx.db.reviewLogs.count()).toBe(1);
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('App — new version (service worker update)', () => {
  function renderWithUpdates(ctx: ReturnType<typeof setupRepos>) {
    let announce: () => void = () => undefined;
    const watchUpdates = vi.fn((onUpdate: () => void) => {
      announce = onUpdate;
      return () => undefined;
    });
    const reload = vi.fn();
    render(
      <App
        repos={ctx.repos}
        clock={ctx.deps.clock}
        timeZone="UTC"
        persistStorage={() => Promise.resolve(true)}
        prefetchStrokes={() => Promise.resolve()}
        reviewTimings={{ tapGuardMs: 0 }}
        watchUpdates={watchUpdates}
        reload={reload}
      />,
    );
    return {
      reload,
      watchUpdates,
      newVersion: () => {
        act(() => {
          announce();
        });
      },
      user: userEvent.setup(),
    };
  }

  it('reloads into the new version right away on the home screen', async () => {
    const { reload, watchUpdates, newVersion } = renderWithUpdates(setupRepos());
    await home();
    expect(watchUpdates).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    newVersion();
    await waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
  });

  it('waits until the user is back home before reloading', async () => {
    const { reload, newVersion, user } = renderWithUpdates(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Import words' }));
    await screen.findByRole('heading', { name: 'Import words' });
    newVersion();
    // Give a wrongly placed reload the chance to happen.
    await act(() => Promise.resolve());
    expect(reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
  });

  it('does not interrupt a review, and reloads home after the rating is saved', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好', '谢谢');
    const { reload, newVersion, user } = renderWithUpdates(ctx);
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    newVersion();
    await rate(user, 'Easy');
    await screen.findByText('谢谢');
    expect(reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    await waitFor(() => {
      expect(reload).toHaveBeenCalledOnce();
    });
    expect(await screen.findByText('1 card due')).toBeInTheDocument(); // the rating was saved
  });
});

describe('App — browser history', () => {
  it('the back button returns from a screen to home instead of leaving the app', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();

    act(() => {
      window.history.back();
    });
    expect(await home()).toBeInTheDocument();
  });

  it('back from the licences returns to Settings, then home', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: 'Open-source licences' }));
    expect(await screen.findByRole('heading', { name: /licences/iu })).toBeInTheDocument();

    act(() => {
      window.history.back();
    });
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    act(() => {
      window.history.back();
    });
    expect(await home()).toBeInTheDocument();
  });
});

describe('App — a screen that crashes', () => {
  it('shows a way back home instead of a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ctx = setupRepos();
    // A broken read that the screen cannot render.
    vi.spyOn(ctx.repos.practice, 'load').mockResolvedValue(
      {} as Awaited<ReturnType<Repositories['practice']['load']>>,
    );
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Free practice' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await user.click(screen.getByRole('button', { name: 'Back to home' }));
    expect(await home()).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe('App — demo deck, words and statistics', () => {
  it('goes from a fresh install to a first review in two taps', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: /^Load HSK1 Demo Deck/u }));
    await user.click(await screen.findByRole('button', { name: 'Start review' }));
    await rate(user, 'Good');
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('opens Statistics and Words & decks and returns home', async () => {
    const ctx = setupRepos();
    await importWords(ctx.repos, '你好');
    const { user } = renderApp(ctx);
    await user.click(await screen.findByRole('button', { name: 'Statistics' }));
    expect(await screen.findByText('Current streak')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    await user.click(await screen.findByRole('button', { name: 'Words & decks' }));
    expect(await screen.findByRole('button', { name: 'Edit 你好' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(await home()).toBeInTheDocument();
  });

  it('reaches Words & decks from Settings and goes back there', async () => {
    const { user } = renderApp(setupRepos());
    await user.click(await screen.findByRole('button', { name: 'Settings' }));
    await user.click(await screen.findByRole('button', { name: /^Load HSK1 Demo Deck/u }));
    expect(await screen.findByText(/^Added 20 words/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Load HSK1 Demo Deck/u }));
    expect(await screen.findByText('The demo deck is already on this device.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Manage words & decks' }));
    expect(await screen.findByText('20 words')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Back' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });
});
