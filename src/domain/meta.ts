// Device-local app state kept in the `meta` table: not user content, so it is not part of backups.
// Values are read back from storage, so each key has a guard; an invalid value reads as absent and
// the caller falls back to its default.
import type { DaySettings } from './day.ts';
import { validateDaySettings } from './day.ts';
import type { DataFingerprint } from './merge.ts';

export interface ReviewSession {
  /** When the current review session started; the summary counts ReviewLogs since then. */
  readonly startedAt: number;
}

/** The topic (deck) the user studies; absent means "All decks". */
export interface TopicSelection {
  readonly deckId: string;
}

/**
 * All data as it was just before the last merge (SPEC §5 "Merge"), for "Undo merge". `backup` is a
 * backup object at the format of that moment; it is validated again before it is restored.
 */
export interface PreMergeSnapshot {
  /** When the merge was applied (epoch ms). */
  readonly takenAt: number;
  readonly backup: unknown;
  /** The data right after the merge, to tell what undoing it would discard. */
  readonly after: DataFingerprint;
}

export interface MetaValues {
  readonly daySettings: DaySettings;
  readonly session: ReviewSession;
  /** When the user last exported a backup (epoch ms). */
  readonly lastExportAt: number;
  /** When this device last finished a cloud sync (epoch ms). */
  readonly lastSyncAt: number;
  readonly topic: TopicSelection;
  readonly preMerge: PreMergeSnapshot;
  /** Study settings as stored; read field by field with readStoredSettings (SPEC §5 "Settings"). */
  readonly settings: Readonly<Record<string, unknown>>;
}

export type MetaKey = keyof MetaValues;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isFingerprint = (v: unknown): boolean =>
  isRecord(v) && ['decks', 'words', 'cards', 'reviewLogs'].every((k) => Array.isArray(v[k]));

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
    lastSyncAt: isTimestamp,
    topic: (v): v is TopicSelection =>
      isRecord(v) && typeof v.deckId === 'string' && v.deckId !== '',
    settings: (v): v is Readonly<Record<string, unknown>> => isRecord(v),
    preMerge: (v): v is PreMergeSnapshot =>
      isRecord(v) && isTimestamp(v.takenAt) && isRecord(v.backup) && isFingerprint(v.after),
  };
