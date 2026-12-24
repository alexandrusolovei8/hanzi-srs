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

/** The topic summary line ("Topic" + the selected decks), which opens the deck checkboxes. */
const topicSummary = () => screen.findByText('Topic');

/** Opens the topic panel and returns the user. */
async function openTopic(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await topicSummary());
  return user;
}

const deckBox = (name: string) => screen.getByRole('checkbox', { name });
const checkedDecks = () =>
  screen
    .getAllByRole('checkbox')
    .filter((c) => (c as HTMLInputElement).checked)
    .map((c) => c.closest('label')?.textContent);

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
    expect(await screen.findByRole('heading', { name: /^Welcome/u })).toBeInTheDocument();
  });
});

describe('HomeScreen — topic selector', () => {
  it('is hidden while there are no decks', async () => {
    renderHome(setupRepos());
    expect(await screen.findByRole('heading', { name: /^Welcome/u })).toBeInTheDocument();
    expect(screen.queryByText('Topic')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('offers "All decks" and every deck, and recounts what is due for the chosen decks', async () => {
    const ctx = setupRepos();
    const hskId = await importDeck(ctx.repos, 'HSK 1', '一', '二', '三');
    const foodId = await importDeck(ctx.repos, 'Food', '米', '面');
    const coloursId = await importDeck(ctx.repos, 'Colours', '红');
    const user = await openTopic(renderHome(ctx));

    expect(await screen.findByText('6 cards due')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual([
      'All decks',
      'Colours',
      'Food',
      'HSK 1',
    ]);
    expect(checkedDecks()).toEqual(['All decks']);

    await user.click(deckBox('Food'));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['Food']);
    expect(await ctx.repos.meta.get('topic')).toEqual({ deckIds: [foodId] });

    await user.click(deckBox('Colours'));
    expect(await screen.findByText('3 cards due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['Colours', 'Food']);
    expect(await ctx.repos.meta.get('topic')).toEqual({ deckIds: [foodId, coloursId] });
    expect((await topicSummary()).closest('summary')).toHaveTextContent('Colours, Food'); // list order

    await user.click(deckBox('Food')); // unticks one deck, keeps the other
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(await ctx.repos.meta.get('topic')).toEqual({ deckIds: [coloursId] });

    await user.click(deckBox('All decks'));
    expect(await screen.findByText('6 cards due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['All decks']);
    expect(await ctx.repos.meta.get('topic')).toBeUndefined();

    await user.click(deckBox('HSK 1'));
    expect(await screen.findByText('3 cards due')).toBeInTheDocument();
    expect(await ctx.repos.meta.get('topic')).toEqual({ deckIds: [hskId] });
  });

  it('goes back to "All decks" when the last ticked deck is unticked', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    unwrap(await ctx.repos.topic.set([foodId]));
    const user = await openTopic(renderHome(ctx));
    expect(await screen.findByText('1 card due')).toBeInTheDocument();

    await user.click(deckBox('Food'));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['All decks']);
    expect(await ctx.repos.meta.get('topic')).toBeUndefined();
  });

  it('saves every deck ticked one by one as "All decks"', async () => {
    const ctx = setupRepos();
    const hskId = await importDeck(ctx.repos, 'HSK 1', '一');
    await importDeck(ctx.repos, 'Food', '米');
    unwrap(await ctx.repos.topic.set([hskId]));
    const user = await openTopic(renderHome(ctx));
    expect(await screen.findByText('1 card due')).toBeInTheDocument();

    await user.click(deckBox('Food'));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['All decks']);
    expect(await ctx.repos.meta.get('topic')).toBeUndefined();
  });

  it('shows the chosen decks right away, while they are being saved', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    await importDeck(ctx.repos, 'Food', '米');
    const original = ctx.repos.topic.set.bind(ctx.repos.topic);
    let release: (() => void) | undefined;
    vi.spyOn(ctx.repos.topic, 'set').mockImplementation(
      (deckIds) =>
        new Promise((resolve) => {
          release = () => {
            void original(deckIds).then(resolve);
          };
        }),
    );
    const user = await openTopic(renderHome(ctx));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();

    await user.click(deckBox('Food'));
    expect(checkedDecks()).toEqual(['Food']); // not snapped back to "All decks" while saving

    release?.();
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['Food']);
  });

  it('leaves out a selected deck that no longer exists', async () => {
    const ctx = setupRepos();
    const hskId = await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    await importDeck(ctx.repos, 'Colours', '红');
    unwrap(await ctx.repos.topic.set([hskId, foodId]));
    unwrap(await ctx.repos.decks.softDelete(foodId));
    await openTopic(renderHome(ctx));

    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['HSK 1']);
    expect(screen.queryByRole('checkbox', { name: 'Food' })).not.toBeInTheDocument();
  });

  it('shows the saved topic when the chosen deck was deleted meanwhile (set refused)', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    const foodId = await importDeck(ctx.repos, 'Food', '米');
    const user = await openTopic(renderHome(ctx));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();
    unwrap(await ctx.repos.decks.softDelete(foodId)); // e.g. from another tab

    await user.click(deckBox('Food'));
    expect(await screen.findByText('1 card due')).toBeInTheDocument();
    expect(checkedDecks()).toEqual(['All decks']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a topic that could not be saved', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    await importDeck(ctx.repos, 'Food', '米');
    vi.spyOn(ctx.repos.topic, 'set').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const user = await openTopic(renderHome(ctx));
    expect(await screen.findByText('2 cards due')).toBeInTheDocument();

    await user.click(deckBox('Food'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The topic could not be saved on this device.',
    );
    // The box was ticked right away; it goes back once the failure is known.
    await waitFor(() => {
      expect(checkedDecks()).toEqual(['All decks']);
    });
    expect(screen.getByText('2 cards due')).toBeInTheDocument(); // still all decks
  });

  it('reports a write error returned by the repository', async () => {
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    await importDeck(ctx.repos, 'Food', '米');
    vi.spyOn(ctx.repos.topic, 'set').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'write-failed', message: 'disk full' },
    });
    const user = await openTopic(renderHome(ctx));

    await user.click(deckBox('HSK 1'));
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
    unwrap(await ctx.repos.topic.set([food]));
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
    const ctx = setupRepos();
    await importDeck(ctx.repos, 'HSK 1', '一');
    renderHome(ctx);
    expect(
      await screen.findByText('Reviewed today: 0 cards · 0 ratings (all decks)'),
    ).toBeInTheDocument();
  });
});

describe('HomeScreen — first run', () => {
  it('welcomes a new user instead of saying nothing is due', async () => {
    renderHome(setupRepos());
    expect(await screen.findByRole('heading', { name: /^Welcome/u })).toBeInTheDocument();
    expect(screen.queryByText('Nothing due right now')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start review' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Reviewed today/u)).not.toBeInTheDocument();
  });

  it('loads the HSK1 demo deck in one tap, and then offers the review', async () => {
    const ctx = setupRepos();
    const user = renderHome(ctx);
    await user.click(await screen.findByRole('button', { name: 'Load HSK1 Demo Deck (20 words)' }));
    expect(await screen.findByText('20 cards due')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Welcome/u })).not.toBeInTheDocument();
  });

  it('opens the import screen from the welcome card, and the study screens from the tiles', async () => {
    const { repos, deps } = setupRepos();
    const onNavigate = vi.fn();
    render(<HomeScreen repos={repos} clock={deps.clock} timeZone="UTC" onNavigate={onNavigate} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Import CSV' }));
    await user.click(screen.getByRole('button', { name: 'Words & decks' }));
    await user.click(screen.getByRole('button', { name: 'Statistics' }));
    expect(onNavigate.mock.calls).toEqual([['import'], ['words'], ['stats']]);
  });
});
