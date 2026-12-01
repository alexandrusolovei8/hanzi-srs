import type { Result } from '../../domain/result.ts';
import { err, ok } from '../../domain/result.ts';
import {
  readStoredSettings,
  validateSettings,
  type SettingsFieldError,
  type SettingsInput,
  type StudySettings,
} from '../../domain/settings.ts';
import type { HanziDb } from '../database.ts';
import { createMetaRepository } from './meta.ts';

export type SettingsSaveError =
  | { readonly kind: 'invalid'; readonly errors: readonly SettingsFieldError[] }
  | { readonly kind: 'write-failed'; readonly message: string };

/** Device-local study settings in `meta` (SPEC §5 "Settings"). Not in backups or merges. */
export function createSettingsRepository(db: HanziDb) {
  const meta = createMetaRepository(db);
  return {
    /** The stored settings, field by field: invalid or missing fields read as their defaults. */
    async get(): Promise<StudySettings> {
      return readStoredSettings(await meta.get('settings'));
    },

    /** Validates the form and saves it; nothing is written when any field is invalid. */
    async save(input: SettingsInput): Promise<Result<StudySettings, SettingsSaveError>> {
      const valid = validateSettings(input);
      if (!valid.ok) return err({ kind: 'invalid', errors: valid.error });
      try {
        await meta.set('settings', { ...valid.value });
        return ok(valid.value);
      } catch (e) {
        return err({ kind: 'write-failed', message: e instanceof Error ? e.message : String(e) });
      }
    },
  };
}

export type SettingsRepository = ReturnType<typeof createSettingsRepository>;
