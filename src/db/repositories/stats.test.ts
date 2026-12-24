import { describe, expect, it } from 'vitest';
import { Grade } from '../../domain/card.ts';
import { createTsFsrsSchedulerFactory } from '../../domain/fsrs/tsFsrsScheduler.ts';
import { DEFAULT_SCHEDULER_SETTINGS } from '../../domain/scheduler.ts';
import { setupRepos, unwrap } from '../test-utils/setup.ts';

async function addWords(ctx: ReturnType<typeof setupRepos>, ...hanzi: string[]) {
  return unwrap(
    await ctx.repos.imports.commit(
      { kind: 'new', name: 'HSK 1' },
      hanzi.map((h) => ({
        hanzi: h,
        pinyin: '',
        meaning: 'm',
        tags: [],
        provided: { pinyin: false, meaning: true, tags: false },
      })),
      { updateChanged: false },
    ),
  );
}

describe('StatsRepository', () => {
  it('computes the streak, today and the weak words from what was rated', async () => {
    const ctx = setupRepos();
    await addWords(ctx, '你', '好');
    const scheduler = unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
    const card = (await ctx.repos.cards.listActive()).find((c) => c.kind === 'recognition');
    unwrap(await ctx.repos.review.rate(scheduler, card?.id ?? '', Grade.Again, 1000));

    const stats = await ctx.repos.stats.load('UTC');
    expect(stats.currentStreak).toBe(1);
    expect(stats.totalReviews).toBe(1);
    expect(stats.activity.at(-1)?.count).toBe(1);
    expect(stats.forecast[0]?.count).toBe(1); // the learning card, back within minutes
    expect(stats.weakWords.map((w) => w.word.id)).toEqual([card?.wordId]);
  });

  it('leaves out deleted words', async () => {
    const ctx = setupRepos();
    const { deckId } = await addWords(ctx, '你');
    const scheduler = unwrap(await createTsFsrsSchedulerFactory()(DEFAULT_SCHEDULER_SETTINGS));
    const card = (await ctx.repos.cards.listActive()).find((c) => c.kind === 'recognition');
    unwrap(await ctx.repos.review.rate(scheduler, card?.id ?? '', Grade.Again, 1000));
    unwrap(await ctx.repos.decks.softDelete(deckId));

    const stats = await ctx.repos.stats.load('UTC');
    expect(stats.weakWords).toEqual([]);
    expect(stats.forecast[0]?.count).toBe(0);
    expect(stats.totalReviews).toBe(1); // the history is kept
  });
});
