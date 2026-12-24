import { isDeleted, type EntityDeps } from '../../domain/entity.ts';
import { readStoredSettings } from '../../domain/settings.ts';
import { buildStatistics, type Statistics } from '../../domain/stats.ts';
import type { HanziDb } from '../database.ts';
import { createMetaRepository } from './meta.ts';

/** Reads what the Statistics screen needs; the figures are computed in domain/stats.ts. */
export function createStatsRepository(db: HanziDb, deps: EntityDeps) {
  const meta = createMetaRepository(db);
  return {
    /** Statistics across all decks, by study days of the stored cutoff hour in `timeZone`. */
    async load(timeZone: string): Promise<Statistics> {
      const tables = [db.words, db.cards, db.reviewLogs, db.meta];
      const data = await db.transaction('r', tables, async () => ({
        settings: readStoredSettings(await meta.get('settings')),
        words: await db.words.toArray(),
        cards: await db.cards.toArray(),
        logs: await db.reviewLogs.toArray(),
      }));
      return buildStatistics({
        now: deps.clock.now(),
        daySettings: { timeZone, cutoffHour: data.settings.cutoffHour },
        words: data.words.filter((w) => !isDeleted(w)),
        cards: data.cards,
        logs: data.logs,
      });
    },
  };
}

export type StatsRepository = ReturnType<typeof createStatsRepository>;
