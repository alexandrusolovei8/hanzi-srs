import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos } from '../../db/test-utils/setup.ts';
import type { ShareOutcome } from '../../platform/share.ts';
import { BackupPanel, type ShareFile } from './BackupPanel.tsx';

const DAY = 24 * 60 * 60 * 1000;

async function renderPanel(outcomes: ShareOutcome[], lastExportDaysAgo?: number) {
  const ctx = setupRepos();
  if (lastExportDaysAgo !== undefined) {
    await ctx.repos.meta.set('lastExportAt', ctx.deps.clock.now() - lastExportDaysAgo * DAY);
  }
  const share = vi.fn<ShareFile>(() => Promise.resolve(outcomes.shift() ?? 'shared'));
  const onRestore = vi.fn();
  const onMerge = vi.fn();
  render(
    <BackupPanel
      backup={ctx.repos.backup}
      clock={ctx.deps.clock}
      timeZone="UTC"
      share={share}
      onRestore={onRestore}
      onMerge={onMerge}
    />,
  );
  await screen.findByText(/Last backup:/u);
  return { ...ctx, share, onRestore, onMerge, user: userEvent.setup() };
}

const exportButton = () => screen.getByRole('button', { name: 'Export backup' });

describe('BackupPanel', () => {
  it('warns when there was never a backup', async () => {
    await renderPanel([]);
    expect(screen.getByText('never')).toBeInTheDocument();
    expect(screen.getByText(/Export a backup now/u)).toBeInTheDocument();
  });

  it('shows the age of the last backup and warns after 7 days', async () => {
    await renderPanel([], 3);
    expect(screen.getByText('3 days ago')).toBeInTheDocument();
    expect(screen.queryByText(/Export a backup now/u)).not.toBeInTheDocument();
  });

  it('warns once 7 days have passed', async () => {
    await renderPanel([], 7);
    expect(screen.getByText('7 days ago')).toBeInTheDocument();
    expect(screen.getByText(/Export a backup now/u)).toBeInTheDocument();
  });

  it('shares a dated JSON file and records the export', async () => {
    const { user, share, repos, deps } = await renderPanel(['shared']);
    await user.click(exportButton());
    expect(await screen.findByText('Backup saved.')).toBeInTheDocument();
    const [file, options] = share.mock.calls[0] ?? [];
    expect(file?.name).toBe('hanzi-srs-backup-2026-01-01.json');
    expect(file?.type).toBe('application/json');
    expect(options).toEqual({ retry: false });
    expect(await repos.backup.lastExportAt()).toBe(deps.clock.now());
    expect(screen.getByText('today')).toBeInTheDocument();
  });

  it('records a download fallback too', async () => {
    const { user, repos } = await renderPanel(['downloaded']);
    await user.click(exportButton());
    expect(await screen.findByText(/Backup downloaded/u)).toBeInTheDocument();
    expect(await repos.backup.lastExportAt()).toBeDefined();
  });

  it('does not record a cancelled share', async () => {
    const { user, repos } = await renderPanel(['cancelled']);
    await user.click(exportButton());
    expect(await screen.findByText(/Export cancelled/u)).toBeInTheDocument();
    expect(await repos.backup.lastExportAt()).toBeUndefined();
    expect(screen.getByText('never')).toBeInTheDocument();
  });

  it('asks for a second tap when the browser needs a fresh gesture, then retries', async () => {
    const { user, share, repos } = await renderPanel(['needs-tap', 'shared']);
    await user.click(exportButton());
    await user.click(await screen.findByRole('button', { name: 'Save backup file' }));
    expect(await screen.findByText('Backup saved.')).toBeInTheDocument();
    expect(share).toHaveBeenCalledTimes(2);
    expect(share.mock.calls[1]?.[1]).toEqual({ retry: true });
    expect(await repos.backup.lastExportAt()).toBeDefined();
  });

  it('reports a failed export', async () => {
    const { user, repos } = await renderPanel([]);
    vi.spyOn(repos.backup, 'createFile').mockRejectedValue(new Error('boom'));
    await user.click(exportButton());
    expect(await screen.findByText(/could not be created/u)).toBeInTheDocument();
    await waitFor(() => {
      expect(exportButton()).toBeEnabled();
    });
  });

  it('says when the last backup date cannot be read, with a retry', async () => {
    const ctx = setupRepos();
    await ctx.repos.meta.set('lastExportAt', ctx.deps.clock.now());
    vi.spyOn(ctx.repos.backup, 'lastExportAt').mockRejectedValueOnce(new Error('VersionError'));
    render(
      <BackupPanel
        backup={ctx.repos.backup}
        clock={ctx.deps.clock}
        timeZone="UTC"
        onRestore={vi.fn()}
        onMerge={vi.fn()}
      />,
    );
    expect(await screen.findByText(/could not be read/u)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('today')).toBeInTheDocument();
  });

  it('still reports a shared backup as saved when its date cannot be stored', async () => {
    const { user, repos } = await renderPanel(['shared']);
    vi.spyOn(repos.backup, 'markExported').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await user.click(exportButton());
    expect(
      await screen.findByText(/Backup saved\. The reminder date could not be stored/u),
    ).toBeInTheDocument();
    expect(screen.queryByText(/could not be created/u)).not.toBeInTheDocument();
  });

  it('opens the restore (replace) and merge (combine) screens, each explained', async () => {
    const { user, onRestore, onMerge } = await renderPanel([]);
    const restore = screen.getByRole('button', { name: 'Restore backup…' });
    const merge = screen.getByRole('button', { name: 'Merge backup…' });
    expect(restore).toHaveAccessibleDescription('Replaces all data on this device.');
    expect(merge).toHaveAccessibleDescription("Combines a backup with this device's data.");
    expect(screen.getByText(/merge in both directions/u)).toBeInTheDocument();

    await user.click(restore);
    expect(onRestore).toHaveBeenCalledOnce();
    await user.click(merge);
    expect(onMerge).toHaveBeenCalledOnce();
  });
});
