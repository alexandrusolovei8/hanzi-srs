import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos } from '../../db/test-utils/setup.ts';
import { BackupShortcut } from './BackupShortcut.tsx';

const DAY = 24 * 60 * 60 * 1000;

async function renderShortcut(lastExportDaysAgo?: number) {
  const ctx = setupRepos();
  if (lastExportDaysAgo !== undefined) {
    await ctx.repos.meta.set('lastExportAt', ctx.deps.clock.now() - lastExportDaysAgo * DAY);
  }
  const onOpen = vi.fn();
  render(<BackupShortcut backup={ctx.repos.backup} clock={ctx.deps.clock} onOpen={onOpen} />);
  return { onOpen, user: userEvent.setup() };
}

describe('BackupShortcut', () => {
  it('shows that there was never a backup and marks it overdue', async () => {
    await renderShortcut();
    const button = await screen.findByRole('button', { name: /Last backup: never/u });
    expect(button).toHaveTextContent('⚠');
    expect(button.className).toContain('border-amber-600');
  });

  it('shows a recent backup without the warning', async () => {
    await renderShortcut(2);
    const button = await screen.findByRole('button', {
      name: /^Backup,\s?Last backup: 2 days ago$/u,
    });
    expect(button).not.toHaveTextContent('⚠');
    expect(button.className).not.toContain('border-amber-600');
  });

  it('warns once 7 days have passed', async () => {
    await renderShortcut(7);
    const button = await screen.findByRole('button', { name: /Last backup: 7 days ago/u });
    expect(button).toHaveTextContent('⚠');
  });

  it('opens the backup screen', async () => {
    const { onOpen, user } = await renderShortcut(0);
    await user.click(await screen.findByRole('button', { name: /Last backup: today/u }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('still opens the backup screen when the date cannot be read', async () => {
    const onOpen = vi.fn();
    const ctx = setupRepos();
    render(
      <BackupShortcut
        backup={{ lastExportAt: () => Promise.reject(new Error('blocked')) }}
        clock={ctx.deps.clock}
        onOpen={onOpen}
      />,
    );
    const button = screen.getByRole('button', { name: 'Backup' });
    await userEvent.setup().click(button);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Last backup/u)).not.toBeInTheDocument();
  });
});
