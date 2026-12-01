import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CardState, type Card } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import { makeReviewLog } from '../../domain/test-utils/fixtures.ts';
import { HomeScreen } from './HomeScreen.tsx';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

async function importDeck(repos: Repositories, name: string, ...hanzi: string[]) {
  const summary = unwrap(
    await repos.imports.commit({ kind: 'new', name }, hanzi.map(candidate), {
      updateChanged: false,
    }),
  );
  return summary.deckId;
}

function renderHome(ctx: ReturnType<typeof setupRepos>) {
  render(
    <HomeScreen repos={ctx.repos} clock={ctx.deps.clock} timeZone="UTC" onNavigate={vi.fn()} />,
  );
  return userEvent.setup();
}

const topicSelect = () => screen.findByRole('combobox', { name: 'Topic' });

describe('HomeScreen', () => {
  it('shows an error with a retry when the due cards cannot be read', async () => {
    const { repos, deps } = setupRepos();
    vi.spyOn(repos.review, 'peek').mockRejectedValueOnce(new Error('VersionError'));
    render(<HomeScreen repos={repos} clock={deps.clock} timeZone="UTC" onNavigate={vi.fn()} />);

    expect(
      await screen.findByText('Your cards could not be read from this device.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument();
  });
});

describe('HomeScreen — topic selector', () => {
  it('is hidden while there are no decks', async () => {
    renderHome(setupRepos());
    expect(await screen.findByText('Nothing due right now')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('offers "All decks" and every deck, and recounts what is due for the chosen topic', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一', '二', '三');
    const foodId = await importDeck(ctx.repos, 'Food', '米', '面');
    const user = renderHome(ctx);

    const select = await topicSelect();
    expect(await screen.findByText('5 cards due')).toBeInTheDocument();
    expect(select).toHaveValue('');
    expect([...screen.getAllByRole('option')].map((o) => o.textContent)).toEqual([
      'All decks',
      'Food',
      'HSK 1',
    ]);

    await user.selectOptions(select, 'Food');
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(select).toHaveValue(foodId);
    expect(await ctx.repos.meta.get('topic')).toEqual({ deckId: foodId });

    await user.selectOptions(select, 'All decks');
    expect(await screen.findByText('5 cards due')).toBeInTheDocument();
    expect(await ctx.repos.meta.get('topic')).toBeUndefined();
  });

  it('shows the chosen topic right away, while it is being saved', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    const original = ctx.repos.topic.set.bind(ctx.repos.topic);
    let release: (() => void) | undefined;
    vi.spyOn(ctx.repos.topic, 'set').mockImplementation(
      (deckId) =>
        new Promise((resolve) => {
          release = () => {
            void original(deckId).then(resolve);
          };
        }),
    );
    const user = renderHome(ctx);
    const select = await topicSelect();

    await user.selectOptions(select, 'Food');
    expect(select).toHaveValue(foodId); // not snapped back to "All decks" while saving

    release?.();
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(select).toHaveValue(foodId);
  });

  it('goes back to "All decks" when the selected deck no longer exists', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    unwrap(await ctx.repos.topic.set(foodId));
    unwrap(await ctx.repos.decks.softDelete(foodId));
    renderHome(ctx);

    const select = await topicSelect();
    expect(select).toHaveValue('');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['All decks', 'HSK 1']);
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
  });

  it('shows "All decks" when the chosen deck was deleted meanwhile (set refused)', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    const user = renderHome(ctx);
    const select = await topicSelect();
    unwrap(await ctx.repos.decks.softDelete(foodId)); // e.g. from another tab

    await user.selectOptions(select, 'Food');
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(select).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a topic that could not be saved', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    await importDeck(ctx.repos, 'Food', '米');
    vi.spyOn(ctx.repos.topic, 'set').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const user = renderHome(ctx);

    await user.selectOptions(await topicSelect(), 'Food');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The topic could not be saved on this device.',
    );
    expect(await screen.findByText('2 cards due')).toBeInTheDocument(); // still all decks
    // The select showed the choice right away; it goes back once the failure is known.
    const select = await topicSelect();
    await waitFor(() => {
      expect(select).toHaveValue('');
    });
  });

  it('reports a write error returned by the repository', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    vi.spyOn(ctx.repos.topic, 'set').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'write-failed', message: 'disk full' },
    });
    const user = renderHome(ctx);

    await user.selectOptions(await topicSelect(), 'HSK 1');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
  });
});

describe('HomeScreen — daily review limit (SPEC §5 "Settings")', () => {
  const DAY_MS = 24 * 60 * 60_000;
  const LIMIT_MESSAGE = /Daily review limit reached \(1\)\. Change it in Settings/u;

  /** Two words whose recognition cards are Review-state cards due since yesterday. */
  async function twoReviewsDue(ctx: ReturnType<typeof setupRepos>) {
    await importDeck(ctx.repos, 'HSK 1', '一', '二');
    const now = ctx.deps.clock.now();
    const cards = (await ctx.repos.cards.listActive())
      .filter((c) => c.kind === 'recognition')
      .map((c) => ({
        ...c,
        state: CardState.Review,
        dueAt: now - DAY_MS,
        lastReviewAt: now - 11 * DAY_MS,
        stability: 10,
        difficulty: 5,
        scheduledDays: 10,
        reps: 3,
      }));
    await ctx.db.cards.bulkPut(cards);
  }

  it('says the limit was reached when review cards due today are held back', async () => {
    // SPEC §5 Settings: home says "Daily review limit reached (N). Change it in Settings".
    const ctx = setupRepos();
    await twoReviewsDue(ctx);
    unwrap(
      await ctx.repos.settings.save({
        desiredRetention: 90,
        newPerDay: 20,
        maxReviewsPerDay: 1,
        cutoffHour: 4,
      }),
    );
    renderHome(ctx);
    expect(await screen.findByText(LIMIT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText('1 card due')).toBeInTheDocument();
  });

  it('says nothing about the limit when no review card is held back', async () => {
    const ctx = setupRepos();
    await twoReviewsDue(ctx);
    renderHome(ctx);
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(screen.queryByText(/Daily review limit reached/u)).not.toBeInTheDocument();
  });
});

describe('HomeScreen — reviewed today (SPEC §5 "Statistics")', () => {
  async function rateAt(ctx: ReturnType<typeof setupRepos>, cards: readonly Card[]) {
    const now = ctx.deps.clock.now();
    await ctx.db.reviewLogs.bulkAdd(
      cards.map((card, i) => makeReviewLog(ctx.deps, card, { reviewedAt: now - 1000 * (i + 1) })),
    );
  }

  it('shows the cards and ratings of the study day across all decks', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const food = await importDeck(ctx.repos, 'Food', '米');
    const [a, b] = (await ctx.repos.cards.listActive()).filter((c) => c.kind === 'recognition');
    if (!a || !b) throw new Error('setup');
    await rateAt(ctx, [a, b, a]);
    unwrap(await ctx.repos.topic.set(food));
    renderHome(ctx);
    expect(
      await screen.findByText('Reviewed today: 2 cards · 3 ratings (all decks)'),
    ).toBeInTheDocument();
  });

  it('uses the singular for one card and one rating', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const [a] = await ctx.repos.cards.listActive();
    if (!a) throw new Error('setup');
    await rateAt(ctx, [a]);
    renderHome(ctx);
    expect(
      await screen.findByText('Reviewed today: 1 card · 1 rating (all decks)'),
    ).toBeInTheDocument();
  });

  it('says 0 cards and 0 ratings before the first rating', async () => {
    renderHome(setupRepos());
    expect(
      await screen.findByText('Reviewed today: 0 cards · 0 ratings (all decks)'),
    ).toBeInTheDocument();
  });
});
