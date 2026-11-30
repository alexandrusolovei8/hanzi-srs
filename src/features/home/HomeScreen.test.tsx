import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos } from '../../db/test-utils/setup.ts';
import { HomeScreen } from './HomeScreen.tsx';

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
