import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CardState, Grade, type Card } from '../../domain/card.ts';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { formatInterval } from '../../domain/interval.ts';
import { err } from '../../domain/result.ts';
import type { SchedulerFactory } from '../../domain/scheduler.ts';
import { makeReviewLog } from '../../domain/test-utils/fixtures.ts';
import { createRepositories, type Repositories } from '../../db/repositories/index.ts';
import { createTestDb } from '../../db/test-utils/testDb.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import ReviewScreen from './ReviewScreen.tsx';
import { createSaveBarrier, type SaveBarrier } from './saveBarrier.ts';
import { TAP_GUARD_MS, UNDO_WINDOW_MS } from './timing.ts';

const MINUTE = 60_000;

const word = (hanzi: string, pinyin: string, meaning: string): ImportCandidate => ({
  hanzi,
  pinyin,
  meaning,
  tags: [],
  provided: { pinyin: true, meaning: true, tags: false },
});

async function setup(words: ImportCandidate[] = [word('你好', 'nǐ hǎo', 'hello')]) {
  const ctx = setupRepos();
  if (words.length > 0) {
    unwrap(
      await ctx.repos.imports.commit({ kind: 'new', name: 'HSK 1' }, words, {
        updateChanged: false,
      }),
    );
  }
  return ctx;
}

function renderScreen(
  repos: Repositories,
  clock: ReturnType<typeof setupRepos>['deps']['clock'],
  props: {
    schedulerFactory?: SchedulerFactory;
    tapGuardMs?: number | undefined;
    undoWindowMs?: number | undefined;
    saveBarrier?: SaveBarrier;
  } = {},
) {
  const onHome = vi.fn();
  // No double-tap guard and no undo window unless a test asks for them: tests tap as soon as a
  // card appears, and most expect a rating to be saved right away.
  const view = render(
    <ReviewScreen
      review={repos.review}
      clock={clock}
      timeZone="UTC"
      onHome={onHome}
      tapGuardMs={0}
      undoWindowMs={0}
      {...props}
    />,
  );
  return { onHome, view, user: userEvent.setup() };
}

const showAnswer = () => screen.findByRole('button', { name: 'Show answer' });
const ratingButtons = () =>
  within(screen.getByRole('group', { name: 'How well did you remember?' })).getAllByRole('button');

/** Waits until the rating buttons are usable (scheduler loaded, nothing saving). */
async function revealed(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await showAnswer());
  await waitFor(() => {
    for (const button of ratingButtons()) expect(button).toBeEnabled();
  });
}

describe('ReviewScreen — one card', () => {
  it('shows the hanzi first and reveals pinyin and meaning on "Show answer"', async () => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    expect(await screen.findByText('你好')).toHaveAttribute('lang', 'zh-Hans');
    expect(screen.queryByText('nǐ hǎo')).not.toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();

    await revealed(user);
    expect(screen.getByText('nǐ hǎo')).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(ratingButtons().map((b) => b.textContent.replace(/[<\d].*$/u, ''))).toEqual([
      'Again',
      'Hard',
      'Good',
      'Easy',
    ]);
    expect(screen.getByRole('status')).toHaveTextContent('Answer: nǐ hǎo, hello');
  });

  it('shows the topic under the header only when one deck is selected', async () => {
    const { repos, deps } = await setup();
    const view = renderScreen(repos, deps.clock).view;
    await showAnswer();
    expect(screen.queryByText(/^Topic:/u)).not.toBeInTheDocument();
    view.unmount();

    const [deck] = await repos.decks.list();
    unwrap(await repos.topic.set(deck ? [deck.id] : []));
    renderScreen(repos, deps.clock);
    expect(await screen.findByText('Topic: HSK 1')).toBeInTheDocument();
  });

  it('says "No meaning yet" when the word has no meaning', async () => {
    const { repos, deps } = await setup([word('好', 'hǎo', '')]);
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    expect(screen.getByText('No meaning yet')).toBeInTheDocument();
  });

  it.each([
    ['Again', Grade.Again],
    ['Hard', Grade.Hard],
    ['Good', Grade.Good],
    ['Easy', Grade.Easy],
  ] as const)('"%s" saves the rating with the time spent on the card', async (label, grade) => {
    const { repos, deps } = await setup();
    const rate = vi.spyOn(repos.review, 'prepare');
    const { user } = renderScreen(repos, deps.clock);
    const [card] = await repos.cards.listActive();
    await showAnswer();
    deps.clock.advance(4000);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: label }));

    await waitFor(() => {
      expect(rate).toHaveBeenCalledOnce();
    });
    expect(rate).toHaveBeenCalledWith(expect.anything(), card, grade, 4000);
    await waitFor(async () => {
      expect(await repos.reviewLogs.listByCard(card?.id ?? '')).toHaveLength(1);
    });
  });
});

describe('ReviewScreen — writing (production) card', () => {
  /** 你好 seen in review on an earlier day: today only its production card is due (new). */
  async function productionDue() {
    const ctx = await setup();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const recognition = (await ctx.repos.cards.listActive()).find((c) => c.kind === 'recognition');
    if (!recognition) throw new Error('setup');
    await ctx.db.cards.update(recognition.id, {
      state: CardState.Review,
      dueAt: ctx.deps.clock.now() + 10 * 24 * 60 * MINUTE,
    } satisfies Partial<Card>);
    return ctx;
  }

  it('asks for the hanzi from pinyin and meaning, with a canvas', async () => {
    const { repos, deps } = await productionDue();
    renderScreen(repos, deps.clock);
    expect(await screen.findByText('Write the word')).toBeInTheDocument();
    expect(screen.getByText('nǐ hǎo')).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
    expect(screen.queryByText('你好')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Your drawing: 0 strokes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('"Show answer" reveals the hanzi and locks the drawing; the rating is saved for that card', async () => {
    const { repos, deps } = await productionDue();
    const { user } = renderScreen(repos, deps.clock);
    const production = (await repos.cards.listActive()).find((c) => c.kind === 'production');

    await revealed(user);
    expect(screen.getByText('你好')).toHaveAttribute('lang', 'zh-Hans');
    expect(screen.getByRole('img', { name: /^Your drawing/u })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Answer: 你好');

    await user.click(screen.getByRole('button', { name: 'Good' }));
    await waitFor(async () => {
      expect(await repos.reviewLogs.listByCard(production?.id ?? '')).toHaveLength(1);
    });
  });
});

describe('ReviewScreen — saving', () => {
  it('a rating whose next card fails to load is not shown as failed and cannot be rated again', async () => {
    const { repos, deps, db } = await setup([
      word('你好', 'nǐ hǎo', 'hello'),
      word('谢谢', 'xièxie', 'thanks'),
    ]);
    const load = vi.spyOn(repos.review, 'load');
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    // The rating is taken, then reloading the queue fails once (e.g. a transient IndexedDB error).
    load.mockRejectedValueOnce(new Error('UnknownError'));
    await user.click(screen.getByRole('button', { name: 'Good' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The next card could not be loaded.',
    );
    expect(screen.queryByText(/could not be saved/u)).not.toBeInTheDocument();
    expect(screen.queryByText('你好')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Good' })).not.toBeInTheDocument();
    expect(await db.reviewLogs.count()).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('disables the rating buttons while a rating is being saved', async () => {
    const { repos, deps } = await setup();
    let finish: (() => void) | undefined;
    const original = repos.review.prepare.bind(repos.review);
    vi.spyOn(repos.review, 'prepare').mockImplementation(
      (...args) =>
        new Promise((resolve) => {
          finish = () => {
            resolve(original(...args));
          };
        }),
    );
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    for (const button of ratingButtons()) expect(button).toBeDisabled();
    finish?.();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Good' })).not.toBeInTheDocument();
    });
  });

  it('a double tap saves one rating (one ReviewLog), not two', async () => {
    const { repos, deps, db } = await setup([
      word('你好', 'nǐ hǎo', 'hello'),
      word('谢谢', 'xièxie', 'thanks'),
    ]);
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    const good = screen.getByRole('button', { name: 'Good' });
    // Two taps in the same frame, before React re-renders with the buttons disabled.
    fireEvent.click(good);
    fireEvent.click(good);
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('shows an error and keeps the card when the rating cannot be saved', async () => {
    const { repos, deps, db } = await setup();
    vi.spyOn(repos.review, 'prepare').mockResolvedValue(
      err({ kind: 'write-failed', message: 'QuotaExceededError' }),
    );
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Again' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(screen.getByText('你好')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Again' })).toBeEnabled();
    });
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('tells the user when the scheduler cannot be loaded', async () => {
    const { repos, deps } = await setup();
    const failing: SchedulerFactory = () =>
      Promise.resolve(err({ kind: 'unavailable', message: 'chunk failed' }));
    const { user } = renderScreen(repos, deps.clock, { schedulerFactory: failing });
    expect(await screen.findByRole('alert')).toHaveTextContent('scheduler could not be loaded');
    await user.click(await showAnswer());
    for (const button of ratingButtons()) expect(button).toBeDisabled();
  });
});

describe('ReviewScreen — database errors', () => {
  it('shows an error with a retry when the queue cannot be loaded on open', async () => {
    const { repos, deps } = await setup();
    vi.spyOn(repos.review, 'load').mockRejectedValueOnce(new Error('VersionError'));
    const { user } = renderScreen(repos, deps.clock);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The cards could not be loaded from this device.',
    );
    expect(screen.queryByText('Loading cards…')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
  });

  it('stays on the summary with an error when "Done" cannot end the session', async () => {
    const { repos, deps } = await setup();
    const finish = vi
      .spyOn(repos.review, 'finishSession')
      .mockRejectedValueOnce(new Error('QuotaExceededError'));
    const { user, onHome } = renderScreen(repos, deps.clock);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await user.click(await screen.findByRole('button', { name: 'Done' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The session could not be closed.');
    expect(onHome).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(finish).toHaveBeenCalledTimes(2);
    expect(onHome).toHaveBeenCalledOnce();
  });
});

describe('ReviewScreen — end of the queue', () => {
  it('shows the session summary, and "Done" ends the session', async () => {
    const { repos, deps } = await setup();
    const finish = vi.spyOn(repos.review, 'finishSession');
    const { user, onHome } = renderScreen(repos, deps.clock);
    await showAnswer();
    deps.clock.advance(3000);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' })); // → Review, days away

    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.getByText('完成')).toHaveAttribute('aria-hidden', 'true');
    const summary = within(screen.getByLabelText('Session summary'));
    expect(summary.getByText('Ratings').nextElementSibling).toHaveTextContent('1');
    expect(summary.getByText('Easy').nextElementSibling).toHaveTextContent('1');
    expect(summary.getByText('Time').nextElementSibling).toHaveTextContent('3 s');

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(finish).toHaveBeenCalledOnce();
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('says clearly when there is nothing to review', async () => {
    const { repos, deps } = await setup([]);
    const { user, onHome } = renderScreen(repos, deps.clock);
    expect(
      await screen.findByRole('heading', { name: 'Nothing to review right now' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('says when only learning cards are left and when the next one is due', async () => {
    const { repos, deps, db } = await setup();
    const card = (await repos.cards.listActive()).find((c) => c.kind === 'recognition');
    if (!card) throw new Error('setup');
    await db.cards.update(card.id, {
      state: CardState.Learning,
      dueAt: deps.clock.now() + 30 * MINUTE,
    } satisfies Partial<Card>);
    // It left New with a rating today, so its production sibling waits until tomorrow.
    await db.reviewLogs.add(makeReviewLog(deps, card, { reviewedAt: deps.clock.now() }));
    const { user } = renderScreen(repos, deps.clock);
    expect(
      await screen.findByRole('heading', { name: 'Only learning cards are left' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/due in 30 min/u)).toBeInTheDocument();

    deps.clock.advance(30 * MINUTE);
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
  });
});

describe('ReviewScreen — daily review limit (SPEC §5 "Settings")', () => {
  it('the done state says the limit was reached when review cards are held back', async () => {
    // SPEC §5 Settings: "The review screen's done state ... say[s] 'Daily review limit reached
    // (N). Change it in Settings' whenever review cards due today are held back by the limit".
    const { repos, deps, db } = await setup();
    const card = (await repos.cards.listActive()).find((c) => c.kind === 'recognition');
    if (!card) throw new Error('setup');
    await db.cards.update(card.id, {
      state: CardState.Review,
      dueAt: deps.clock.now() - 24 * 60 * MINUTE,
      lastReviewAt: deps.clock.now() - 11 * 24 * 60 * MINUTE,
      stability: 10,
      difficulty: 5,
      scheduledDays: 10,
      reps: 3,
    } satisfies Partial<Card>);
    // 0 = no review cards; no new cards either, so the queue is empty.
    unwrap(
      await repos.settings.save({
        desiredRetention: 90,
        newPerDay: 0,
        maxReviewsPerDay: 0,
        cutoffHour: 4,
      }),
    );
    renderScreen(repos, deps.clock);
    expect(
      await screen.findByText(/Daily review limit reached \(0\)\. Change it in Settings/u),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show answer' })).not.toBeInTheDocument();
  });

  it('the done state says nothing about the limit when nothing is held back', async () => {
    const { repos, deps } = await setup([]);
    renderScreen(repos, deps.clock);
    expect(
      await screen.findByRole('heading', { name: 'Nothing to review right now' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Daily review limit reached/u)).not.toBeInTheDocument();
  });
});

describe('ReviewScreen — resuming', () => {
  it('reopening the app mid-session resumes the same session with the next card', async () => {
    const ctx = await setup([word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')]);
    const first = renderScreen(ctx.repos, ctx.deps.clock);
    await revealed(first.user);
    await first.user.click(screen.getByRole('button', { name: 'Easy' }));
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    first.view.unmount(); // the app is closed

    // A new app instance over the same IndexedDB.
    const { db } = createTestDb({ indexedDB: ctx.indexedDB });
    const reopened = createRepositories(db, ctx.deps);
    const second = renderScreen(reopened, ctx.deps.clock);
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    await revealed(second.user);
    await second.user.click(screen.getByRole('button', { name: 'Easy' }));

    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    expect(screen.getByText('Ratings').nextElementSibling).toHaveTextContent('2');
  });
});

describe('ReviewScreen — double tap and answer time (SPEC §5 "Review session")', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];

  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    fireEvent(document, new Event('visibilitychange'));
  }

  it('ignores "Show answer" for a moment after a new card appears', async () => {
    const { repos, deps } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { tapGuardMs: 300 });
    // The first card is guarded too; wait it out.
    await waitFor(async () => {
      expect(await showAnswer()).not.toHaveAttribute('aria-disabled');
    });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));

    // The second tap of a double tap lands where "Show answer" now is: nothing happens.
    const next = await showAnswer();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    await user.click(next);
    expect(screen.queryByRole('group', { name: 'How well did you remember?' })).toBeNull();

    // After the guard, the same tap reveals the answer.
    await waitFor(() => {
      expect(next).not.toHaveAttribute('aria-disabled');
    });
    await user.click(next);
    expect(screen.getByRole('group', { name: 'How well did you remember?' })).toBeInTheDocument();
  });

  it('two taps on a grade save one rating', async () => {
    const { repos, deps } = await setup(TWO_WORDS);
    const rate = vi.spyOn(repos.review, 'prepare');
    const { user } = renderScreen(repos, deps.clock, { tapGuardMs: 300 });
    await waitFor(async () => {
      expect(await showAnswer()).not.toHaveAttribute('aria-disabled');
    });
    await revealed(user);
    await user.dblClick(screen.getByRole('button', { name: 'Good' }));
    await showAnswer();
    expect(rate).toHaveBeenCalledOnce();
  });

  it('does not count the time the page was hidden', async () => {
    const { repos, deps } = await setup();
    const rate = vi.spyOn(repos.review, 'prepare');
    const { user } = renderScreen(repos, deps.clock);
    await showAnswer();
    try {
      deps.clock.advance(2000);
      setVisibility('hidden');
      deps.clock.advance(10 * MINUTE); // phone locked
      setVisibility('visible');
      deps.clock.advance(3000);
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    }
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await waitFor(() => {
      expect(rate).toHaveBeenCalledOnce();
    });
    expect(rate).toHaveBeenCalledWith(expect.anything(), expect.anything(), Grade.Good, 5000);
  });

  it('caps the answer time at 60 s', async () => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    const [card] = await repos.cards.listActive();
    await showAnswer();
    deps.clock.advance(5 * MINUTE); // the tab was left open
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await waitFor(async () => {
      expect(await repos.reviewLogs.listByCard(card?.id ?? '')).toHaveLength(1);
    });
    const [log] = await repos.reviewLogs.listByCard(card?.id ?? '');
    expect(log?.durationMs).toBe(60_000);
  });
});

describe('ReviewScreen — session summary markup', () => {
  it('groups every term with its value (a valid <dl>)', async () => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    const dl = await screen.findByLabelText('Session summary');
    expect(dl.tagName).toBe('DL');
    const groups = [...dl.children];
    expect(groups).toHaveLength(8); // Cards, New, Ratings, four grades, Time
    for (const group of groups) {
      expect(group.tagName).toBe('DIV');
      expect([...group.children].map((c) => c.tagName)).toEqual(['DT', 'DD']);
    }
  });
});

describe('ReviewScreen — undo window (SPEC §5 "Review session")', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];
  const LONG = 60 * MINUTE; // the window never ends by itself in these tests
  const undoButton = () => screen.queryByRole('button', { name: 'Undo' });
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  async function rate(user: ReturnType<typeof userEvent.setup>, label: string) {
    await revealed(user);
    await user.click(screen.getByRole('button', { name: label }));
  }

  it('keeps the rating pending, shows Undo, and Undo discards it: nothing is written', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await rate(user, 'Good');

    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    expect(screen.getByText('Rated Good')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Rated Good · Undo');
    expect(undoButton()).not.toHaveFocus(); // the notice never takes the focus
    expect(await db.reviewLogs.count()).toBe(0);

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
    expect(await showAnswer()).toBeInTheDocument(); // the answer is hidden again
    expect(undoButton()).toBeNull();
    await sleep(50);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('saves the rating when the window ends, and Undo is gone', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: 100 });
    await rate(user, 'Good');
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await waitFor(async () => {
      expect(await db.reviewLogs.count()).toBe(1);
    });
    await waitFor(() => {
      expect(undoButton()).toBeNull();
    });
  });

  it('rating the next card saves the pending one first (at most one is pending)', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Easy');
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    await rate(user, 'Easy');
    await waitFor(async () => {
      expect(await db.reviewLogs.count()).toBe(1);
    });
    // The second one becomes pending after the first is saved (the actions run one after another).
    expect(await screen.findByText('Rated Easy')).toBeInTheDocument();
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('Back saves the pending rating before going home', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    await user.click(screen.getByRole('button', { name: /Home/u }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('"Done" saves the pending rating; the summary already counted it', async () => {
    const { repos, deps, db } = await setup();
    const finish = vi.spyOn(repos.review, 'finishSession');
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Easy');
    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    const summary = within(screen.getByLabelText('Session summary'));
    expect(summary.getByText('Ratings').nextElementSibling).toHaveTextContent('1');
    expect(await db.reviewLogs.count()).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    expect(finish).toHaveBeenCalledOnce();
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('leaving the screen (unmount) saves the pending rating and the barrier reports it', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const barrier = createSaveBarrier();
    const { user, view } = renderScreen(repos, deps.clock, {
      undoWindowMs: LONG,
      saveBarrier: barrier,
    });
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    view.unmount();
    expect(await barrier.settled()).toBe('saved');
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it.each([
    [
      'the page becomes hidden',
      () => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        fireEvent(document, new Event('visibilitychange'));
      },
    ],
    [
      'pagehide fires',
      () => {
        fireEvent(window, new Event('pagehide'));
      },
    ],
  ])('saves the pending rating when %s', async (_, trigger) => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    try {
      trigger();
      await waitFor(async () => {
        expect(await db.reviewLogs.count()).toBe(1);
      });
      expect(undoButton()).toBeNull();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    }
  });

  it('Again on a learning card brings it back when its 1-minute step is due', async () => {
    const { repos, deps } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await rate(user, 'Again'); // 你好 → learning, due in 1 min; still pending
    expect(await screen.findByText('谢谢')).toBeInTheDocument();

    deps.clock.advance(MINUTE + 1000);
    await rate(user, 'Good'); // saves 你好's rating first, then 谢谢's is pending
    expect(await screen.findByText('你好')).toBeInTheDocument(); // its step is due now
  });

  it('Undo is not offered once the save has started', async () => {
    const { repos, deps } = await setup(TWO_WORDS);
    let finish: (() => void) | undefined;
    const original = repos.review.commit.bind(repos.review);
    vi.spyOn(repos.review, 'commit').mockImplementation(
      (pending) =>
        new Promise((resolve) => {
          finish = () => {
            resolve(original(pending));
          };
        }),
    );
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => {
      expect(undoButton()).toBeNull();
    });
    expect(screen.getByText('Rated Good')).toBeInTheDocument();
    finish?.();
    await waitFor(() => {
      expect(screen.queryByText('Rated Good')).toBeNull();
    });
  });

  it('a card that changed elsewhere is not saved and the user is told', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    const [first] = await repos.cards.listActive();
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    await db.cards.update(first?.id ?? '', { updatedAt: deps.clock.now() + 1 }); // another tab
    fireEvent(window, new Event('pagehide'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This card changed elsewhere; your rating was not saved.',
    );
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('a card rated elsewhere after it was shown is not rated again here', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock);
    const [first] = await repos.cards.listActive();
    expect(await screen.findByText('你好')).toBeInTheDocument();
    await revealed(user);
    await db.cards.update(first?.id ?? '', { updatedAt: deps.clock.now() + 1 }); // another tab
    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This card changed elsewhere; your rating was not saved.',
    );
    await sleep(50);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('a failed save keeps the rating with "Try again", and Back stays on the screen', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const commit = vi
      .spyOn(repos.review, 'commit')
      .mockResolvedValueOnce(err({ kind: 'write-failed', message: 'QuotaExceededError' }));
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await rate(user, 'Good');
    await screen.findByRole('button', { name: 'Undo' });
    await user.click(screen.getByRole('button', { name: /Home/u })); // Back: the save fails
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(onHome).not.toHaveBeenCalled();
    expect(await db.reviewLogs.count()).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(async () => {
      expect(await db.reviewLogs.count()).toBe(1);
    });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the countdown pauses while Undo has the focus and resumes when it leaves', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: 150 });
    await rate(user, 'Good');
    const undo = await screen.findByRole('button', { name: 'Undo' });
    act(() => {
      undo.focus();
    });
    await sleep(400);
    expect(await db.reviewLogs.count()).toBe(0);
    expect(undoButton()).toBeInTheDocument();

    act(() => {
      undo.blur();
    });
    await waitFor(async () => {
      expect(await db.reviewLogs.count()).toBe(1);
    });
  });
});

describe('ReviewScreen — actions run one after another (SPEC §5 "Review session")', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];
  const LONG = 60 * MINUTE;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    });

  /** Holds the next call of `method` until release() is called. */
  function holdNext(repos: Repositories, method: 'prepare' | 'load' | 'commit') {
    type Method = (...args: unknown[]) => Promise<unknown>;
    const review = repos.review as unknown as Record<string, Method>;
    const original: Method = (review[method] as Method).bind(review);
    let armed = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(review, method).mockImplementation(async (...args: unknown[]) => {
      if (armed) {
        armed = false;
        await gate;
      }
      return original(...args);
    });
    return {
      release: () => {
        release();
      },
    };
  }

  it.each([
    [
      'the page becomes hidden',
      () => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        fireEvent(document, new Event('visibilitychange'));
      },
    ],
    [
      'pagehide fires',
      () => {
        fireEvent(window, new Event('pagehide'));
      },
    ],
  ])('a rating prepared after %s is saved at once, without an undo window', async (_, hide) => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await revealed(user);
    const prepare = holdNext(repos, 'prepare');
    await user.click(screen.getByRole('button', { name: 'Good' }));
    try {
      hide();
      prepare.release();
      await waitFor(async () => {
        expect(await db.reviewLogs.count()).toBe(1);
      });
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      fireEvent(document, new Event('visibilitychange'));
      fireEvent(window, new Event('pageshow'));
    }
  });

  it('Back tapped while a rating is being prepared waits for it and saves it before leaving', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await revealed(user);
    const prepare = holdNext(repos, 'prepare');
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await user.click(screen.getByRole('button', { name: /Home/u }));
    prepare.release();
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('Undo tapped before the next card has loaded brings the undone card back', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    await revealed(user);
    const load = holdNext(repos, 'load'); // the reload after the rating
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    load.release();
    await sleep(100);
    expect(screen.getByText('你好')).toBeInTheDocument();
    expect(screen.queryByText('谢谢')).toBeNull();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Rating undone');
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('a save refused after the screen is gone does not reload the queue', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const barrier = createSaveBarrier();
    const load = vi.spyOn(repos.review, 'load');
    const { user, view } = renderScreen(repos, deps.clock, {
      undoWindowMs: LONG,
      saveBarrier: barrier,
    });
    const [first] = await repos.cards.listActive();
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByRole('button', { name: 'Undo' });
    await db.cards.update(first?.id ?? '', { updatedAt: deps.clock.now() + 1 }); // another tab
    const calls = load.mock.calls.length;
    view.unmount();
    expect(await barrier.settled()).toBe('failed');
    await sleep(50);
    expect(load).toHaveBeenCalledTimes(calls); // review.load writes (session, topic)
  });

  it('a rating refused as stale does not rate the next card in its place', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    const [first] = await repos.cards.listActive();
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    await revealed(user);
    await db.cards.update(first?.id ?? '', { updatedAt: deps.clock.now() + 1 }); // another tab
    const prepare = vi.spyOn(repos.review, 'prepare');
    await user.click(screen.getByRole('button', { name: 'Good' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This card changed elsewhere');
    await sleep(50);
    expect(prepare).not.toHaveBeenCalled(); // the screen changed under the tap
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('Back on the summary decides with the queue as it is after the save, not before', async () => {
    const { repos, deps, db } = await setup();
    const finish = vi.spyOn(repos.review, 'finishSession');
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: LONG });
    const card = (await repos.cards.listActive()).find((c) => c.kind === 'recognition');
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    expect(await screen.findByRole('heading', { name: 'Session complete' })).toBeInTheDocument();
    await db.cards.update(card?.id ?? '', { updatedAt: deps.clock.now() + 1 }); // another tab
    await user.click(screen.getByRole('button', { name: /Home/u }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    // The rating was refused: the card is due again, so the session is not over.
    expect(finish).not.toHaveBeenCalled();
  });
});

describe('ReviewScreen — the save barrier sees every pending rating (SPEC §5 "Review session")', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];
  const LONG = 60 * MINUTE;

  it('a pending rating is tracked as soon as it is created, not when the screen unmounts', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const barrier = createSaveBarrier();
    const { user, onHome } = renderScreen(repos, deps.clock, {
      undoWindowMs: LONG,
      saveBarrier: barrier,
    });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByRole('button', { name: 'Undo' });
    expect(barrier.idle()).toBe(false); // a screen mounted now would wait for it
    let settled: string | undefined = 'not yet';
    const waiting = barrier.settled().then((outcome) => {
      settled = outcome;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).toBe('not yet');

    await user.click(screen.getByRole('button', { name: /Home/u }));
    await waiting;
    expect(settled).toBe('saved');
    expect(onHome).toHaveBeenCalledOnce();
    expect(await db.reviewLogs.count()).toBe(1);
  });

  it('a retry that saves leaves the outcome "saved", without the failure notice', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    vi.spyOn(repos.review, 'commit').mockResolvedValueOnce(
      err({ kind: 'write-failed', message: 'QuotaExceededError' }),
    );
    const barrier = createSaveBarrier();
    const { user, onHome } = renderScreen(repos, deps.clock, {
      undoWindowMs: LONG,
      saveBarrier: barrier,
    });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByRole('button', { name: 'Undo' });
    await user.click(screen.getByRole('button', { name: /Home/u })); // the save fails
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(async () => {
      expect(await db.reviewLogs.count()).toBe(1);
    });
    await user.click(screen.getByRole('button', { name: /Home/u }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    expect(await barrier.settled()).toBe('saved');
  });

  it('an undone rating settles without a failure', async () => {
    const { repos, deps } = await setup(TWO_WORDS);
    const barrier = createSaveBarrier();
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: LONG, saveBarrier: barrier });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('你好')).toBeInTheDocument();
    expect(await barrier.settled()).toBe('saved');
  });
});

describe('ReviewScreen — real timings: 5-second undo window, 400 ms tap guard', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];
  /** The screen's own defaults: undefined props fall back to UNDO_WINDOW_MS and TAP_GUARD_MS. */
  const REAL = { undoWindowMs: undefined, tapGuardMs: undefined };

  it('the defaults are a 5-second window and a 400 ms guard', () => {
    expect(UNDO_WINDOW_MS).toBe(5000);
    expect(TAP_GUARD_MS).toBe(400);
  });

  it('a rating stays undoable for 5 seconds and is saved when they end', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const { repos, deps, db } = await setup(TWO_WORDS);
      renderScreen(repos, deps.clock, REAL);
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      await waitFor(async () => {
        expect(await showAnswer()).not.toHaveAttribute('aria-disabled');
      });
      await revealed(user);
      await user.click(screen.getByRole('button', { name: 'Good' }));
      expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 200));
      expect(await db.reviewLogs.count()).toBe(0);
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(400));
      await waitFor(async () => {
        expect(await db.reviewLogs.count()).toBe(1);
      });
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Undo is not held by the 400 ms guard: tapped at once, it brings the card back', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user } = renderScreen(repos, deps.clock, REAL);
    await waitFor(async () => {
      expect(await showAnswer()).not.toHaveAttribute('aria-disabled');
    });
    await revealed(user);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Good' })).not.toHaveAttribute('aria-disabled');
    });
    await user.click(screen.getByRole('button', { name: 'Good' }));
    const undo = await screen.findByRole('button', { name: 'Undo' });
    // The next card is still inside its guard…
    expect(await showAnswer()).toHaveAttribute('aria-disabled', 'true');
    // …but Undo is not: it is a new button, so a double tap on a grade cannot land on it.
    expect(undo).not.toHaveAttribute('aria-disabled');
    await user.click(undo);
    expect(await screen.findByText('你好')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('a double tap on "Done" ends the session once', async () => {
    const { repos, deps } = await setup();
    const finish = vi.spyOn(repos.review, 'finishSession');
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: UNDO_WINDOW_MS });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    const done = await screen.findByRole('button', { name: 'Done' });
    await user.dblClick(done);
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(finish).toHaveBeenCalledOnce();
    expect(onHome).toHaveBeenCalledOnce();
  });

  it('a double tap on Back leaves once', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    const { user, onHome } = renderScreen(repos, deps.clock, { undoWindowMs: UNDO_WINDOW_MS });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByRole('button', { name: 'Undo' });
    await user.dblClick(screen.getByRole('button', { name: /Home/u }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onHome).toHaveBeenCalledOnce();
    expect(await db.reviewLogs.count()).toBe(1);
  });
});

describe('ReviewScreen — a save that keeps failing (SPEC §5 "Review session")', () => {
  const TWO_WORDS = [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];
  const LONG = 60 * MINUTE;

  it('"Discard rating" asks first, then drops the rating and lets the user leave', async () => {
    const { repos, deps, db } = await setup(TWO_WORDS);
    vi.spyOn(repos.review, 'commit').mockResolvedValue(
      err({ kind: 'write-failed', message: 'QuotaExceededError' }),
    );
    const barrier = createSaveBarrier();
    const { user, onHome } = renderScreen(repos, deps.clock, {
      undoWindowMs: LONG,
      saveBarrier: barrier,
    });
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Good' }));
    await screen.findByRole('button', { name: 'Undo' });
    await user.click(screen.getByRole('button', { name: /Home/u })); // fails: stays
    await user.click(await screen.findByRole('button', { name: 'Try again' })); // fails again
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(onHome).not.toHaveBeenCalled();

    // First tap only asks; the safe choice has the focus.
    await user.click(screen.getByRole('button', { name: 'Discard rating' }));
    const confirm = screen.getByRole('group', { name: /Discard this rating\?/u });
    expect(within(confirm).getByRole('button', { name: 'Keep rating' })).toHaveFocus();
    await user.click(within(confirm).getByRole('button', { name: 'Keep rating' }));
    expect(screen.queryByRole('group', { name: /Discard this rating\?/u })).toBeNull();
    expect(screen.getByRole('button', { name: 'Discard rating' })).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('could not be saved'); // still kept

    await user.click(screen.getByRole('button', { name: 'Discard rating' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    // Not saved: the card is due again and comes back with its answer hidden.
    expect(await screen.findByText('你好')).toBeInTheDocument();
    expect(screen.queryByText('Rated Good')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Rating discarded');
    expect(await db.reviewLogs.count()).toBe(0);

    await user.click(screen.getByRole('button', { name: /Home/u }));
    await waitFor(() => {
      expect(onHome).toHaveBeenCalledOnce();
    });
    expect(await barrier.settled()).toBe('saved'); // discarded on purpose: no failure notice
  });
});

describe('ReviewScreen — no flicker between cards', () => {
  it('keeps the rated card on screen, inert, until the next one is read', async () => {
    const { repos, deps } = await setup([
      word('你好', 'nǐ hǎo', 'hello'),
      word('谢谢', 'xièxie', 'thanks'),
    ]);
    const original = repos.review.load.bind(repos.review);
    const load = vi.spyOn(repos.review, 'load');
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: 60_000 });
    await revealed(user);
    let finish: (() => void) | undefined;
    load.mockImplementationOnce(
      (...args) =>
        new Promise((resolve) => {
          finish = () => {
            resolve(original(...args));
          };
        }),
    );
    await user.click(screen.getByRole('button', { name: 'Good' }));

    await waitFor(() => {
      expect(finish).toBeDefined();
    });
    expect(screen.getByText('你好')).toBeInTheDocument();
    expect(screen.queryByText('Loading cards…')).not.toBeInTheDocument();
    for (const button of ratingButtons()) expect(button).toBeDisabled();
    // The Undo notice floats over the screen instead of pushing the card down.
    expect(screen.getByTestId('undo-toast')).toHaveClass('fixed');

    finish?.();
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    expect(screen.queryByText('你好')).not.toBeInTheDocument();
  });
});

describe('ReviewScreen — interval previews', () => {
  it('shows on each grade when the card would come back', async () => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    expect(screen.getByRole('button', { name: 'Again' })).toHaveAccessibleDescription('1m');
    expect(screen.getByRole('button', { name: 'Good' })).toHaveAccessibleDescription('10m');
    expect(screen.getByRole('button', { name: 'Easy' })).toHaveAccessibleDescription(
      /^\d+(\.\d)?(d|mo)$/u,
    );
  });

  it('previews what the rating then saves', async () => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    await revealed(user);
    const easy = screen.getByRole('button', { name: 'Easy' }).textContent.replace('Easy', '');
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await waitFor(async () => {
      const card = (await repos.cards.listActive()).find((c) => c.reps === 1);
      expect(card).toBeDefined();
      expect(easy).toBe(formatInterval((card?.dueAt ?? 0) - deps.clock.now()));
    });
  });
});

describe('ReviewScreen — keyboard', () => {
  const two = () => [word('你好', 'nǐ hǎo', 'hello'), word('谢谢', 'xièxie', 'thanks')];

  async function ready() {
    await waitFor(() => {
      for (const button of ratingButtons()) expect(button).toBeEnabled();
    });
  }

  it.each([' ', '{Enter}'])('shows the answer with %j', async (key) => {
    const { repos, deps } = await setup();
    const { user } = renderScreen(repos, deps.clock);
    await showAnswer();
    await user.keyboard(key);
    expect(screen.getByText('nǐ hǎo')).toBeInTheDocument();
  });

  it.each([
    ['1', Grade.Again],
    ['2', Grade.Hard],
    ['3', Grade.Good],
    ['4', Grade.Easy],
  ] as const)('rates with %s', async (key, grade) => {
    const { repos, deps } = await setup();
    const prepare = vi.spyOn(repos.review, 'prepare');
    const { user } = renderScreen(repos, deps.clock);
    await showAnswer();
    await user.keyboard(key); // nothing to rate while the answer is hidden
    expect(prepare).not.toHaveBeenCalled();
    await user.keyboard(' ');
    await ready();
    await user.keyboard(key);
    await waitFor(() => {
      expect(prepare).toHaveBeenCalledWith(expect.anything(), expect.anything(), grade, 0);
    });
  });

  it('undoes with Z', async () => {
    const { repos, deps, db } = await setup(two());
    const { user } = renderScreen(repos, deps.clock, { undoWindowMs: 60_000 });
    await showAnswer();
    await user.keyboard(' ');
    await ready();
    await user.keyboard('3');
    expect(await screen.findByText('谢谢')).toBeInTheDocument();
    await user.keyboard('z');
    expect(await screen.findByText('你好')).toBeInTheDocument();
    expect(screen.queryByTestId('undo-toast')).not.toBeInTheDocument();
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('leaves alone keys with modifiers, and keys typed into a field', async () => {
    const { repos, deps } = await setup();
    renderScreen(repos, deps.clock);
    await showAnswer();
    fireEvent.keyDown(window, { key: ' ', ctrlKey: true });
    fireEvent.keyDown(window, { key: ' ', repeat: true });
    const input = document.body.appendChild(document.createElement('input'));
    fireEvent.keyDown(input, { key: ' ' });
    input.remove();
    expect(screen.queryByText('nǐ hǎo')).not.toBeInTheDocument();
  });
});

describe('ReviewScreen — session progress', () => {
  it('advances with every rating', async () => {
    const { repos, deps } = await setup([
      word('你好', 'nǐ hǎo', 'hello'),
      word('谢谢', 'xièxie', 'thanks'),
    ]);
    const { user } = renderScreen(repos, deps.clock);
    const bar = () => screen.getByRole('progressbar', { name: 'Session progress' });
    await showAnswer();
    expect(bar()).toHaveAttribute('aria-valuenow', '0');
    expect(bar()).toHaveAttribute('aria-valuemax', '2');
    await revealed(user);
    await user.click(screen.getByRole('button', { name: 'Easy' }));
    await waitFor(() => {
      expect(bar()).toHaveAttribute('aria-valuenow', '1');
    });
    expect(bar()).toHaveAttribute('aria-valuemax', '2');
  });
});
