// Device-local app state kept in the `meta` table: not user content, so it is not part of backups.
// Values are read back from storage, so each key has a guard; an invalid value reads as absent and
// the caller falls back to its default.
import type { DaySettings } from './day.ts';
import { validateDaySettings } from './day.ts';

export interface ReviewSession {
  /** When the current review session started; the summary counts ReviewLogs since then. */
  readonly startedAt: number;
}

export interface MetaValues {
  readonly daySettings: DaySettings;
  readonly session: ReviewSession;
  /** When the user last exported a backup (epoch ms). */
  readonly lastExportAt: number;
}

export type MetaKey = keyof MetaValues;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isTimestamp = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

export const META_GUARDS: { readonly [K in MetaKey]: (value: unknown) => value is MetaValues[K] } =
  {
    daySettings: (v): v is DaySettings =>
      isRecord(v) &&
      typeof v.timeZone === 'string' &&
      typeof v.cutoffHour === 'number' &&
      validateDaySettings({ timeZone: v.timeZone, cutoffHour: v.cutoffHour }).ok,
    session: (v): v is ReviewSession => isRecord(v) && isTimestamp(v.startedAt),
    lastExportAt: isTimestamp,
  };
