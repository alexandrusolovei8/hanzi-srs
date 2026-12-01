// Study settings (SPEC §5 "Settings"): device-local, stored in `meta` under `settings`, never in
// backups or merges. Pure: validation and reading a stored value field by field.
// M4b SKELETON: validation and reading are stubs; see the TODO(M4b) markers.
import type { Result } from './result.ts';
import { ok } from './result.ts';

export interface StudySettings {
  /** FSRS target recall probability, 0.70–0.99 (shown as an integer percent). */
  readonly desiredRetention: number;
  /** New cards introduced per study day, shared by both card kinds. 0–200. */
  readonly newPerDay: number;
  /** Review-state cards per study day, across all decks. 0–9999. */
  readonly maxReviewsPerDay: number;
  /** Local hour (browser time zone) at which a new study day starts. 0–23. */
  readonly cutoffHour: number;
}

export type SettingsField = keyof StudySettings;

export const DEFAULT_SETTINGS: StudySettings = {
  desiredRetention: 0.9,
  newPerDay: 20,
  maxReviewsPerDay: 200,
  cutoffHour: 4,
};

/** Inclusive limits as the user types them: desired retention is an integer percent. */
export const SETTINGS_LIMITS: { readonly [F in SettingsField]: { min: number; max: number } } = {
  desiredRetention: { min: 70, max: 99 },
  newPerDay: { min: 0, max: 200 },
  maxReviewsPerDay: { min: 0, max: 9999 },
  cutoffHour: { min: 0, max: 23 },
};

/** What the form submits: each field as typed (an empty input is `undefined`). */
export type SettingsInput = { readonly [F in SettingsField]: number | undefined };

export interface SettingsFieldError {
  readonly field: SettingsField;
  readonly min: number;
  readonly max: number;
}

/**
 * Validates a form submission. Desired retention comes in as a percent (90) and is returned as a
 * fraction (0.9). All fields must be finite integers within SETTINGS_LIMITS; one error per field.
 */
export function validateSettings(
  input: SettingsInput,
): Result<StudySettings, readonly SettingsFieldError[]> {
  // TODO(M4b): real validation. Stub: accepts anything, missing fields take the default.
  return ok({
    desiredRetention:
      input.desiredRetention === undefined
        ? DEFAULT_SETTINGS.desiredRetention
        : input.desiredRetention / 100,
    newPerDay: input.newPerDay ?? DEFAULT_SETTINGS.newPerDay,
    maxReviewsPerDay: input.maxReviewsPerDay ?? DEFAULT_SETTINGS.maxReviewsPerDay,
    cutoffHour: input.cutoffHour ?? DEFAULT_SETTINGS.cutoffHour,
  });
}

/**
 * Reads a stored value field by field: every missing or invalid field falls back to its default
 * (damaged data, older format). Never fails.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- TODO(M4b): stub
export function readStoredSettings(_stored: unknown): StudySettings {
  // TODO(M4b): read valid fields. Stub: always the defaults (the M4a behavior).
  return DEFAULT_SETTINGS;
}

/** The form's initial values: desired retention as an integer percent. */
export function settingsToInput(settings: StudySettings): SettingsInput {
  return {
    desiredRetention: Math.round(settings.desiredRetention * 100),
    newPerDay: settings.newPerDay,
    maxReviewsPerDay: settings.maxReviewsPerDay,
    cutoffHour: settings.cutoffHour,
  };
}
