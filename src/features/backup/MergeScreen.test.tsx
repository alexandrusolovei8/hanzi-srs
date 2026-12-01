import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ImportCandidate } from '../../domain/importCandidate.ts';
import { fakeClock, sequentialIds } from '../../domain/test-utils/fakes.ts';
import { makeReviewLog } from '../../domain/test-utils/fixtures.ts';
import { createRepositories } from '../../db/repositories/index.ts';
import { createTestDb } from '../../db/test-utils/testDb.ts';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import type { ShareFile } from './BackupPanel.tsx';
import MergeScreen from './MergeScreen.tsx';

const DAY = 86_400_000;

const candidate = (hanzi: string): ImportCandidate => ({
  hanzi,
  pinyin: '',
  meaning: 'm',
  tags: [],
  provided: { pinyin: false, meaning: true, tags: false },
});

async function addWords(repos: Repositories, hanzi: string[]) {
  const [deck] = await repos.decks.list();
  const target = deck
    ? ({ kind: 'existing', deckId: deck.id } as const)
    : ({ kind: 'new', name: 'HSK 1' } as const);
  unwrap(await repos.imports.commit(target, hanzi.map(candidate), { updateChanged: false }));
}

async function fileOf(repos: Repositories) {
  const { json, name } = await repos.backup.createFile('UTC');
  return new File([json], name, { type: 'application/json' });
}

/** This device and another one that started from the same data. */
async function setup(share: ShareFile = vi.fn<ShareFile>(), timeZone = 'UTC') {
  const other = setupRepos();
  await addWords(other.repos, ['你好']);
  // Its own id sequence: real devices never generate the same UUIDs.
  const deps = { clock: fakeClock(), newId: sequentialIds('this') };
  const { db } = createTestDb();
  const ctx = { db, deps, repos: createRepositories(db, deps) };
  unwrap(await ctx.repos.backup.restore(await (await fileOf(other.repos)).text()));
  const onClose = vi.fn();
  render(
    <MergeScreen backup={ctx.repos.backup} timeZone={timeZone} onClose={onClose} share={share} />,
  );
  return { ...ctx, other, onClose, share, user: userEvent.setup() };
}

const fileInput = () => screen.getByLabelText('Backup file (.json)');
const confirmBox = () => screen.findByRole('checkbox', { name: /Merge this backup/u });

describe('MergeScreen', () => {
  it('explains merge vs restore and previews the changes without writing', async () => {
    const { user, other, db } = await setup();
    expect(screen.getByText(/merge in both directions/u)).toBeInTheDocument();
    expect(
      screen.getByText(
        'To avoid duplicates, import your CSV on one device only and move the data with Merge or Restore.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo merge…' })).not.toBeInTheDocument();
    await addWords(other.repos, ['谢谢', '朋友']);

    await user.upload(fileInput(), await fileOf(other.repos));

    expect(await screen.findByText('Words: 2 new, 1 unchanged')).toBeInTheDocument();
    expect(screen.getByText('Reviews: 0 new')).toBeInTheDocument();
    expect(screen.queryByText('Check before merging')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
    expect(await db.words.count()).toBe(1);
  });

  it('merges after the confirmation and then offers undo', async () => {
    const { user, other, db } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    expect(await screen.findByText('✓ Backup merged')).toBeInTheDocument();
    expect(await db.words.count()).toBe(2);
    expect(await screen.findByRole('button', { name: 'Undo merge…' })).toBeInTheDocument();
  });

  it('warns about future dates, deck cascades and cards that become inactive', async () => {
    const { user, other, repos, deps } = await setup();
    // This device adds a word to the deck; the other device (clock 2 days ahead) deletes the deck.
    await addWords(repos, ['谢谢']);
    other.deps.clock.set(deps.clock.now() + 2 * DAY);
    const [deck] = await other.repos.decks.list();
    unwrap(await other.repos.decks.softDelete(deck?.id ?? ''));

    await user.upload(fileInput(), await fileOf(other.repos));

    const alert = await screen.findByRole('region', { name: 'Check before merging' });
    expect(alert).toHaveTextContent('Check before merging');
    expect(alert).toHaveTextContent(/dated more than a day in the future/u);
    expect(alert).toHaveTextContent('1 word will be deleted because its deck was deleted.');
    expect(alert).toHaveTextContent(/4 cards on this device will become inactive/u);
  });

  it('warns that undo will not be available and needs a second confirmation', async () => {
    const { user, other, db, deps } = await setup();
    await addWords(other.repos, ['谢谢']);
    const [card] = await db.cards.toArray();
    if (!card) throw new Error('setup');
    // Damaged local data: a review log whose card does not exist.
    await db.reviewLogs.add(makeReviewLog(deps, { ...card, id: 'ghost' }, { id: 'orphan' }));

    await user.upload(fileInput(), await fileOf(other.repos));
    expect(await screen.findByRole('region', { name: 'Check before merging' })).toHaveTextContent(
      /"Undo merge" will not be available after this merge/u,
    );
    expect(screen.queryByText(/so the merge can be undone/u)).not.toBeInTheDocument();
    await user.click(await confirmBox());
    const merge = screen.getByRole('button', { name: 'Merge' });
    expect(merge).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /without the option to undo/u }));
    await user.click(merge);

    expect(await screen.findByText('✓ Backup merged')).toBeInTheDocument();
    expect(await db.words.count()).toBe(2);
    expect(screen.queryByRole('button', { name: 'Undo merge…' })).not.toBeInTheDocument();
  });

  it('warns about cards reviewed on both devices whose older state is replaced', async () => {
    const { user, other, db, deps } = await setup();
    const [card] = await db.cards.toArray(); // the same card id exists on both devices
    if (!card) throw new Error('setup');
    // Reviewed here…
    const here = deps.clock.now();
    await db.cards.put({ ...card, lastReviewAt: here, reps: 1, updatedAt: here });
    await db.reviewLogs.add(makeReviewLog(deps, card, { id: 'mine', reviewedAt: here }));
    // …and on the other device, later.
    const later = here + 1000;
    await other.db.cards.put({ ...card, lastReviewAt: later, reps: 1, updatedAt: later });
    await other.db.reviewLogs.add(
      makeReviewLog(other.deps, card, { id: 'theirs', reviewedAt: later }),
    );

    await user.upload(fileInput(), await fileOf(other.repos));

    expect(await screen.findByRole('region', { name: 'Check before merging' })).toHaveTextContent(
      '1 card was reviewed on both devices: it keeps the state of its latest review, the other device’s progress on it is replaced (all reviews are kept in the history).',
    );
  });

  it('never shows two alerts at once: preview warnings are not an alert', async () => {
    const { user, other, db, deps } = await setup();
    other.deps.clock.set(deps.clock.now() + 2 * DAY); // future dates → a preview warning
    await addWords(other.repos, ['谢谢']);
    vi.spyOn(db.meta, 'put').mockRejectedValueOnce(new DOMException('quota', 'QuotaExceededError'));
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    expect(await screen.findByText(/does not have enough free storage/u)).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Check before merging' })).toBeInTheDocument();
  });

  it('asks to confirm the undo in a labelled group (not an alert) and moves focus to it', async () => {
    const { user, other } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await user.click(await screen.findByRole('button', { name: 'Undo merge…' }));

    const group = await screen.findByRole('group', { name: 'Undo the merge?' });
    expect(within(group).getByRole('button', { name: 'Undo merge' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Keep the merged data' })).toBeInTheDocument();
    expect(screen.queryAllByRole('alert')).toEqual([]);
    expect(group).toContainElement(document.activeElement as HTMLElement);
  });

  it('(a) warns about a studied word a newer copy deactivates, and needs a confirmation', async () => {
    const { user, other, db, deps } = await setup();
    const [word] = await db.words.toArray();
    const [card] = await db.cards.toArray();
    if (!word || !card) throw new Error('setup');
    // Studied here…
    await db.reviewLogs.add(makeReviewLog(deps, card, { id: 'mine' }));
    // …while the other device has its own, newer copy of the same word (e.g. the CSV imported
    // again there).
    const later = deps.clock.now() + 1000;
    await other.db.words.add({ ...word, id: 'their-copy', createdAt: later, updatedAt: later });

    await user.upload(fileInput(), await fileOf(other.repos));

    expect(await screen.findByRole('region', { name: 'Check before merging' })).toHaveTextContent(
      '1 studied word will become inactive because a more recently changed copy of it exists: 你好. Its reviews stay in the history but its progress is no longer used.',
    );
    await user.click(await confirmBox());
    const merge = screen.getByRole('button', { name: 'Merge' });
    expect(merge).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /these words will become inactive/u }));
    expect(merge).toBeEnabled();
  });

  it('(b) warns about words hidden by a newer deleted copy, listing at most 10', async () => {
    const { user, other, db, deps } = await setup();
    const [deck] = await db.decks.toArray();
    if (!deck) throw new Error('setup');
    const hanzi = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '百', '千'];
    const later = deps.clock.now() + 1000;
    for (const [i, h] of hanzi.entries()) {
      const base = {
        deckId: deck.id,
        hanzi: h,
        pinyin: '',
        meaning: 'm',
        meaningSource: 'user' as const,
        tags: [],
        createdAt: deps.clock.now(),
      };
      await db.words.add({ ...base, id: `mine-${String(i)}`, updatedAt: deps.clock.now() });
      // The other device added and then deleted its own copy, more recently.
      await other.db.words.add({
        ...base,
        id: `theirs-${String(i)}`,
        updatedAt: later,
        deletedAt: later,
      });
    }

    await user.upload(fileInput(), await fileOf(other.repos));

    const region = await screen.findByRole('region', { name: 'Check before merging' });
    expect(region).toHaveTextContent(
      '12 words will be hidden on both devices because a copy of each was deleted more recently: 一, 七, 三, 九, 二, 五, 八, 六, 十, 千 and 2 more.',
    );
    await user.click(await confirmBox());
    expect(screen.getByRole('button', { name: 'Merge' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /these words will become inactive/u }));
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText('✓ Backup merged')).toBeInTheDocument();
  });

  it('is never stuck when undo stops being possible after the preview', async () => {
    const { user, other, db, deps } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    expect(
      screen.queryByRole('checkbox', { name: /without the option to undo/u }),
    ).not.toBeInTheDocument();
    // Meanwhile (e.g. another tab) the local data gets a review log without its card.
    const [card] = await db.cards.toArray();
    if (!card) throw new Error('setup');
    await db.reviewLogs.add(makeReviewLog(deps, { ...card, id: 'ghost' }, { id: 'orphan' }));

    await user.click(screen.getByRole('button', { name: 'Merge' }));

    expect(await screen.findByText(/could not be undone/u)).toBeInTheDocument();
    const box = await screen.findByRole('checkbox', { name: /without the option to undo/u });
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText('✓ Backup merged')).toBeInTheDocument();
  });

  it('is never stuck when the merge would now hide a word the preview did not list', async () => {
    const { user, other, repos, deps } = await setup();
    // The same word added on both devices; this device's copy is newer, so the preview hides nothing.
    await addWords(other.repos, ['书']);
    deps.clock.advance(1000);
    await addWords(repos, ['书']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    expect(
      screen.queryByRole('checkbox', { name: /these words will become inactive/u }),
    ).not.toBeInTheDocument();
    // Another tab deletes this device's 书: the other copy would now be hidden.
    const mine = (await repos.words.listByDeck((await repos.decks.list())[0]?.id ?? '')).find(
      (w) => w.hanzi === '书',
    );
    deps.clock.advance(1000);
    unwrap(await repos.words.softDelete(mine?.id ?? ''));

    await user.click(screen.getByRole('button', { name: 'Merge' }));

    expect(
      await screen.findByText(/would now hide words you have not confirmed: 书/u),
    ).toBeInTheDocument();
    // The error shows first; the refreshed preview replaces the old one after another read, so
    // wait for the region's new content (findByRole alone would match the old region at once).
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Check before merging' })).toHaveTextContent(
        /hidden on both devices .*: 书/u,
      );
    });
    await user.click(screen.getByRole('checkbox', { name: /these words will become inactive/u }));
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText('✓ Backup merged')).toBeInTheDocument();
  });

  it('says when the device is full and changes nothing', async () => {
    const { user, other, db } = await setup();
    await addWords(other.repos, ['谢谢']);
    vi.spyOn(db.meta, 'put').mockRejectedValueOnce(new DOMException('quota', 'QuotaExceededError'));
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    expect(await screen.findByText(/does not have enough free storage/u)).toBeInTheDocument();
    expect(screen.getByText('✕ Nothing was changed')).toBeInTheDocument();
    expect(await db.words.count()).toBe(1);
  });

  it('rejects a file that is not a backup', async () => {
    const { user } = await setup();
    await user.upload(fileInput(), new File(['{'], 'x.json', { type: 'application/json' }));
    expect(await screen.findByText(/not a Hanzi SRS backup/u)).toBeInTheDocument();
  });

  it('before undoing, says how many reviews since the merge will be discarded', async () => {
    const { user, other, db, deps } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await screen.findByText('✓ Backup merged');

    const [card] = await db.cards.toArray();
    if (!card) throw new Error('setup');
    for (const id of ['r1', 'r2']) {
      await db.reviewLogs.add(
        makeReviewLog(deps, card, { id, reviewedAt: deps.clock.now() + DAY }),
      );
    }
    await user.click(await screen.findByRole('button', { name: 'Undo merge…' }));
    expect(
      await screen.findByText(/Changes made since the merge will be lost: 2 reviews/u),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo merge' }));

    expect(await screen.findByText(/Merge undone/u)).toBeInTheDocument();
    expect(await db.words.count()).toBe(1);
    expect(await db.reviewLogs.count()).toBe(0);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Undo merge…' })).not.toBeInTheDocument();
    });
  });

  it('before undoing, lists every change made since the merge, not only reviews', async () => {
    const { user, other, repos } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await screen.findByText('✓ Backup merged');
    await addWords(repos, ['朋友', '老师']); // imported after the merge, no reviews

    await user.click(await screen.findByRole('button', { name: 'Undo merge…' }));

    expect(await screen.findByText(/2 words/u)).toBeInTheDocument();
    expect(screen.queryByText(/No reviews were made since the merge/u)).not.toBeInTheDocument();
  });

  it('can discard the undo copy to free the storage it uses', async () => {
    const { user, other, repos } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    await user.click(await screen.findByRole('button', { name: 'Discard undo copy' }));

    expect(await screen.findByText(/Undo copy discarded/u)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Undo merge…' })).not.toBeInTheDocument();
    });
    expect(await repos.backup.undoInfo()).toBeUndefined();
  });

  it('can keep the merged data instead of undoing', async () => {
    const { user, other, db } = await setup();
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await user.click(await screen.findByRole('button', { name: 'Undo merge…' }));
    expect(await screen.findByText(/Nothing was changed since the merge/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep the merged data' }));
    expect(await screen.findByRole('button', { name: 'Undo merge…' })).toBeInTheDocument();
    expect(await db.words.count()).toBe(2);
  });

  it('saves the pre-merge copy through the share sheet, asking for another tap if needed', async () => {
    const share = vi
      .fn<ShareFile>()
      .mockResolvedValueOnce('needs-tap')
      .mockResolvedValueOnce('shared');
    const { user, other } = await setup(share);
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    await user.click(await screen.findByRole('button', { name: 'Save pre-merge copy' }));
    expect(await screen.findByText(/Tap "Save pre-merge copy" again/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save pre-merge copy' }));
    expect(await screen.findByText('Pre-merge copy saved.')).toBeInTheDocument();
    expect(share).toHaveBeenLastCalledWith(expect.any(File), { retry: true });
    const [file] = share.mock.calls[0] ?? [];
    expect(file?.name).toBe('hanzi-srs-pre-merge-2026-01-01.json');
  });

  it('says when the file brings nothing new, and offers no undo for it', async () => {
    const { user, other } = await setup();
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(
      await screen.findByText('Nothing to merge: this device already has everything in this file.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo merge…' })).not.toBeInTheDocument();
  });

  it("shows dates in the app's time zone, not the browser's", async () => {
    const timeZone = 'Pacific/Kiritimati'; // UTC+14: a different calendar day from UTC
    const { user, other, deps } = await setup(vi.fn<ShareFile>(), timeZone);
    await addWords(other.repos, ['谢谢']);
    const file = await fileOf(other.repos);
    const inZone = (ms: number) => new Date(ms).toLocaleString(undefined, { timeZone });

    await user.upload(fileInput(), file);
    expect(
      await screen.findByText(`Created ${inZone(other.deps.clock.now())}`),
    ).toBeInTheDocument();
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText(`Last merge: ${inZone(deps.clock.now())}`)).toBeInTheDocument();
  });

  it('reports a failed save of the pre-merge copy as such, not as unchanged data', async () => {
    const share = vi.fn<ShareFile>().mockRejectedValueOnce(new Error('share sheet crashed'));
    const { user, other } = await setup(share);
    await addWords(other.repos, ['谢谢']);
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));

    await user.click(await screen.findByRole('button', { name: 'Save pre-merge copy' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The pre-merge copy was not saved. Try again.');
    expect(alert).not.toHaveTextContent(/Nothing was changed|data was not changed/u);
  });

  it('closes from the done step', async () => {
    const { user, other, onClose } = await setup();
    await user.upload(fileInput(), await fileOf(other.repos));
    await user.click(await confirmBox());
    await user.click(screen.getByRole('button', { name: 'Merge' }));
    await user.click(await screen.findByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
