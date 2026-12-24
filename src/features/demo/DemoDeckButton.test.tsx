import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_DECK_NAME } from '../../domain/demoDeck.ts';
import { err } from '../../domain/result.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import { DemoDeckButton } from './DemoDeckButton.tsx';
import { loadDemoDeck } from './loadDemoDeck.ts';

const button = () => screen.getByRole('button', { name: 'Load HSK1 Demo Deck (20 words)' });

describe('loadDemoDeck', () => {
  it('creates the deck with 20 words and their cards, and adds nothing the second time', async () => {
    const { repos } = setupRepos();
    expect(unwrap(await loadDemoDeck(repos))).toMatchObject({ added: 20, skipped: 0 });
    expect(unwrap(await loadDemoDeck(repos))).toMatchObject({ added: 0, skipped: 20 });
    expect((await repos.decks.list()).map((d) => d.name)).toEqual([DEMO_DECK_NAME]);
    expect(await repos.cards.listActive()).toHaveLength(40);
  });
});

describe('DemoDeckButton', () => {
  it('loads once, even when tapped twice at once', async () => {
    const { repos } = setupRepos();
    const commit = vi.spyOn(repos.imports, 'commit');
    const onLoaded = vi.fn();
    render(<DemoDeckButton repos={repos} onLoaded={onLoaded} className="" />);
    const tapped = button();
    fireEvent.click(tapped);
    fireEvent.click(tapped);
    await waitFor(() => {
      expect(onLoaded).toHaveBeenCalledOnce();
    });
    expect(commit).toHaveBeenCalledOnce();
  });

  it.each([
    ['is refused', () => Promise.resolve(err({ kind: 'write-failed' as const, message: 'x' }))],
    ['throws', () => Promise.reject(new Error('QuotaExceededError'))],
  ])('says so when the import %s, and can be tried again', async (_, commit) => {
    const { repos } = setupRepos();
    vi.spyOn(repos.imports, 'commit').mockImplementationOnce(commit);
    const onLoaded = vi.fn();
    render(<DemoDeckButton repos={repos} onLoaded={onLoaded} className="" />);
    const user = userEvent.setup();
    await user.click(button());
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
    expect(onLoaded).not.toHaveBeenCalled();

    await user.click(button());
    await waitFor(() => {
      expect(onLoaded).toHaveBeenCalledOnce();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
