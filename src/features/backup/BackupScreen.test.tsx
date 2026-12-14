import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos } from '../../db/test-utils/setup.ts';
import BackupScreen from './BackupScreen.tsx';

describe('BackupScreen', () => {
  it('shows the backup options under a header that goes back home', async () => {
    const ctx = setupRepos();
    const onClose = vi.fn();
    const onRestore = vi.fn();
    const onMerge = vi.fn();
    render(
      <BackupScreen
        backup={ctx.repos.backup}
        clock={ctx.deps.clock}
        timeZone="UTC"
        onClose={onClose}
        onRestore={onRestore}
        onMerge={onMerge}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Backup' })).toBeInTheDocument();
    expect(await screen.findByText('never')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export backup' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore backup…' }));
    await user.click(screen.getByRole('button', { name: 'Merge backup…' }));
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(onRestore).toHaveBeenCalledOnce();
    expect(onMerge).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
