import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Grade } from '../../domain/card.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import { DEFAULT_SCHEDULER_SETTINGS } from '../../domain/scheduler.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import StatsScreen from './StatsScreen.tsx';

const NOW = Date.UTC(2026, 11, 24, 12);

async function setup() {
  const ctx = setupRepos();
  ctx.deps.clock.set(NOW);
  unwrap(
    await ctx.repos.imports.commit(
      { kind: 'new', name: 'HSK 1' },
      [
        {
          hanzi: '你好',
          pinyin: 'nǐ hǎo',
          meaning: 'hello',
          tags: [],
          provided: { pinyin: true, meaning: true, tags: false },
        },
      ],
      { updateChanged: false },
    ),
  );
  return ctx;
}

const tile = (label: string) => screen.getByText(label).closest('div');

describe('StatsScreen', () => {
  it('starts empty: no streak, no retention, no weak words', async () => {
    const { repos } = await setup();
    render(<StatsScreen stats={repos.stats} timeZone="UTC" onClose={vi.fn()} />);
    expect(await screen.findByText('Starts with your first review')).toBeInTheDocument();
    expect(tile('Current streak')).toHaveTextContent('0 days');
    expect(tile('Retention')).toHaveTextContent('—');
    expect(screen.getByRole('img', { name: /0 reviews on 0 days/ })).toBeInTheDocument();
    expect(screen.queryByText('Show as a table')).not.toBeInTheDocument();
    expect(screen.getByText(/Nothing is giving you trouble/)).toBeInTheDocument();
  });

  it('shows the streak, the activity, the forecast and the weak words after a review', async () => {
    const ctx = await setup();
    const scheduler = unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
    const card = (await ctx.repos.cards.listActive()).find((c) => c.kind === 'recognition');
    unwrap(await ctx.repos.review.rate(scheduler, card?.id ?? '', Grade.Again, 1000));
    render(<StatsScreen stats={ctx.repos.stats} timeZone="UTC" onClose={vi.fn()} />);

    expect(await screen.findByText('Keep it going')).toBeInTheDocument();
    expect(tile('Current streak')).toHaveTextContent('1 day');
    expect(tile('Total reviews')).toHaveTextContent('1');
    expect(screen.getByRole('img', { name: /1 review on 1 day/ })).toBeInTheDocument();

    const cells = screen.getAllByTestId('heat');
    expect(cells).toHaveLength(11 * 7 + 4);
    const today = cells.at(-1);
    expect(today).toHaveAttribute('data-level', '4');
    expect(today).toHaveAttribute('title', 'Dec 24: 1 review');
    await userEvent.setup().click(today as HTMLElement);
    expect(screen.getByText('Dec 24: 1 review')).toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Dec 24 1' })).toBeInTheDocument();

    expect(screen.getByText('Today').closest('li')).toHaveTextContent('1');
    expect(screen.getByText('Tomorrow')).toBeInTheDocument();

    const weak = within(screen.getByRole('list', { name: 'Weak words' }));
    expect(weak.getByText('你好')).toBeInTheDocument();
    expect(weak.getByText('1× Again')).toBeInTheDocument();
  });

  it('shows the retention of learned cards', async () => {
    const { repos } = await setup();
    const real = await repos.stats.load('UTC');
    vi.spyOn(repos.stats, 'load').mockResolvedValue({
      ...real,
      retention: 0.875,
      retentionReviews: 8,
    });
    render(<StatsScreen stats={repos.stats} timeZone="UTC" onClose={vi.fn()} />);
    expect(await screen.findByText('88%')).toBeInTheDocument();
    expect(screen.getByText('8 reviews, last 30 days')).toBeInTheDocument();
  });

  it('says when the statistics cannot be read, and tries again', async () => {
    const { repos } = await setup();
    vi.spyOn(repos.stats, 'load').mockRejectedValueOnce(new Error('VersionError'));
    render(<StatsScreen stats={repos.stats} timeZone="UTC" onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Current streak')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
