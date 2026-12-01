import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import RestoreScreen from './RestoreScreen.tsx';

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: '',
  tags: [],
  provided: { pinyin: false, meaning: false, tags: false },
});

async function addWords(repos: Repositories, deck: string, hanzi: string[]) {
  unwrap(
    await repos.imports.commit({ kind: 'new', name: deck }, hanzi.map(candidate), {
      updateChanged: false,
    }),
  );
}

/** A backup file with three words, made on another "device". */
async function backupFile() {
  const other = setupRepos();
  await addWords(other.repos, 'HSK 1', ['你好', '谢谢', '朋友']);
  const { json, name } = await other.repos.backup.createFile('UTC');
  return new File([json], name, { type: 'application/json' });
}

async function renderScreen() {
  const ctx = setupRepos();
  await addWords(ctx.repos, 'Mine', ['我']);
  const onClose = vi.fn();
  render(<RestoreScreen backup={ctx.repos.backup} onClose={onClose} />);
  return { ...ctx, onClose, user: userEvent.setup() };
}

const fileInput = () => screen.getByLabelText('Backup file (.json)');

describe('RestoreScreen', () => {
  it('shows what the backup contains and what it will replace, and asks for confirmation', async () => {
    const { user, db } = await renderScreen();
    await user.upload(fileInput(), await backupFile());

    expect(await screen.findByText('Words: 3')).toBeInTheDocument();
    expect(screen.getByText('Reviews: 0')).toBeInTheDocument();
    expect(screen.getByText('This replaces ALL data on this device.')).toBeInTheDocument();
    expect(await screen.findByText(/Your current 1 words and 0 reviews/u)).toBeInTheDocument();
    const replace = screen.getByRole('button', { name: 'Replace all data' });
    expect(replace).toBeDisabled();
    expect(await db.words.count()).toBe(1); // nothing written by the preview
  });

  it('replaces the data only after the explicit confirmation', async () => {
    const { user, db, onClose } = await renderScreen();
    await user.upload(fileInput(), await backupFile());
    await user.click(await screen.findByRole('checkbox', { name: /all data on this device/u }));
    await user.click(screen.getByRole('button', { name: 'Replace all data' }));

    expect(await screen.findByText('✓ Backup restored')).toBeInTheDocument();
    expect((await db.words.toArray()).map((w) => w.hanzi).sort()).toEqual(['你好', '朋友', '谢谢']);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows the same counts after restoring as before (deleted rows are not counted)', async () => {
    const other = setupRepos();
    await addWords(other.repos, 'HSK 1', ['你好', '谢谢', '朋友']);
    const [deck] = await other.repos.decks.list();
    const friend = (await other.repos.words.listByDeck(deck?.id ?? '')).find(
      (w) => w.hanzi === '朋友',
    );
    unwrap(await other.repos.words.softDelete(friend?.id ?? ''));
    const { json, name } = await other.repos.backup.createFile('UTC');

    const { user } = await renderScreen();
    await user.upload(fileInput(), new File([json], name, { type: 'application/json' }));
    expect(await screen.findByText('Words: 2')).toBeInTheDocument();
    expect(screen.getByText('Cards: 4')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /all data on this device/u }));
    await user.click(screen.getByRole('button', { name: 'Replace all data' }));

    await screen.findByText('✓ Backup restored');
    expect(screen.getByText('Words: 2')).toBeInTheDocument();
    expect(screen.getByText('Cards: 4')).toBeInTheDocument();
  });

  it('rejects a file that is not a valid backup and keeps the data', async () => {
    const { user, db } = await renderScreen();
    await user.upload(fileInput(), new File(['hanzi\n你好'], 'words.json'));
    expect(await screen.findByText(/not a Hanzi SRS backup/u)).toBeInTheDocument();

    await user.upload(
      fileInput(),
      new File([JSON.stringify({ schemaVersion: 1, exportedAt: 0, decks: [] })], 'b.json'),
    );
    expect(await screen.findByText(/damaged or incomplete: words: /u)).toBeInTheDocument();

    await user.upload(fileInput(), new File([new Uint8Array([0x7b, 0xff])], 'bin.json'));
    await waitFor(() => {
      expect(screen.getByText(/not a Hanzi SRS backup/u)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Replace all data' })).not.toBeInTheDocument();
    expect(await db.words.count()).toBe(1);
  });

  it('shows a write failure and keeps the data', async () => {
    const { user, db, repos } = await renderScreen();
    vi.spyOn(repos.backup, 'restore').mockResolvedValue({
      ok: false,
      error: { kind: 'write-failed', message: 'QuotaExceededError' },
    });
    await user.upload(fileInput(), await backupFile());
    await user.click(await screen.findByRole('checkbox', { name: /all data on this device/u }));
    await user.click(screen.getByRole('button', { name: 'Replace all data' }));
    expect(await screen.findByText(/current data was not changed/u)).toBeInTheDocument();
    expect(await db.words.count()).toBe(1);
  });

  it('says when the current data cannot be counted, with a retry', async () => {
    const ctx = setupRepos();
    await addWords(ctx.repos, 'Mine', ['我']);
    vi.spyOn(ctx.repos.backup, 'deviceCounts').mockRejectedValueOnce(new Error('VersionError'));
    render(<RestoreScreen backup={ctx.repos.backup} onClose={vi.fn()} />);
    const user = userEvent.setup();
    await user.upload(fileInput(), await backupFile());

    expect(
      await screen.findByText('The data on this device could not be counted.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Your current 1 words and 0 reviews/u)).toBeInTheDocument();
  });

  it('can go back to choose another file, or leave', async () => {
    const { user, onClose } = await renderScreen();
    await user.upload(fileInput(), await backupFile());
    await user.click(await screen.findByRole('button', { name: 'Choose another file' }));
    expect(fileInput()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '‹ Home' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('RestoreScreen — dates (SPEC §5 "Backup format": Restore)', () => {
  it("shows the backup's creation time in the app's time zone", async () => {
    const other = setupRepos();
    await addWords(other.repos, 'HSK 1', ['你好']);
    const { json, name } = await other.repos.backup.createFile('UTC');
    const ctx = setupRepos();
    // A zone whose date differs from UTC's at the fake clock's time, so the check is meaningful.
    const timeZone = 'Pacific/Kiritimati';
    render(<RestoreScreen backup={ctx.repos.backup} timeZone={timeZone} onClose={vi.fn()} />);
    const user = userEvent.setup();
    await user.upload(fileInput(), new File([json], name, { type: 'application/json' }));

    const createdAt = other.deps.clock.now();
    const inZone = new Date(createdAt).toLocaleString(undefined, { timeZone });
    expect(inZone).not.toBe(new Date(createdAt).toLocaleString(undefined, { timeZone: 'UTC' }));
    expect(await screen.findByText(`Created ${inZone}`)).toBeInTheDocument();
  });
});
