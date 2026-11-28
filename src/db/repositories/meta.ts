import { META_GUARDS, type MetaKey, type MetaValues } from '../../domain/meta.ts';
import type { HanziDb } from '../database.ts';

export interface MetaRow {
  readonly key: string;
  readonly value: unknown;
}

/** Typed access to the device-local `meta` table. Invalid stored values read as undefined. */
export function createMetaRepository(db: HanziDb) {
  return {
    async get<K extends MetaKey>(key: K): Promise<MetaValues[K] | undefined> {
      const row = await db.meta.get(key);
      const guard = META_GUARDS[key] as (value: unknown) => value is MetaValues[K];
      return row && guard(row.value) ? row.value : undefined;
    },

    async set<K extends MetaKey>(key: K, value: MetaValues[K]): Promise<void> {
      await db.meta.put({ key, value });
    },

    async remove(key: MetaKey): Promise<void> {
      await db.meta.delete(key);
    },
  };
}

export type MetaRepository = ReturnType<typeof createMetaRepository>;
