// Study settings (SPEC §5 "Settings"): device-local, stored in `meta` under `settings`, never in
// backups or merges. Pure: validation and reading a stored value field by field.
import type { Result } from './result.ts';
import { err, ok } from './result.ts';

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

const FIELDS: readonly SettingsField[] = [
  'desiredRetention',
  'newPerDay',
  'maxReviewsPerDay',
  'cutoffHour',
];

function inLimits(value: unknown, field: SettingsField): value is number {
  const { min, max } = SETTINGS_LIMITS[field];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Validates a form submission. Desired retention comes in as a percent (90) and is returned as a
 * fraction (0.9). All fields must be finite integers within SETTINGS_LIMITS; one error per invalid
 * field, in the order of the form.
 */
export function validateSettings(
  input: SettingsInput,
): Result<StudySettings, readonly SettingsFieldError[]> {
  const errors = FIELDS.filter((field) => !inLimits(input[field], field)).map((field) => ({
    field,
    ...SETTINGS_LIMITS[field],
  }));
  if (errors.length > 0) return err(errors);
  // Every field passed inLimits, so none is undefined.
  const value = (field: SettingsField) => input[field] as number;
  return ok({
    desiredRetention: value('desiredRetention') / 100,
    newPerDay: value('newPerDay'),
    maxReviewsPerDay: value('maxReviewsPerDay'),
    cutoffHour: value('cutoffHour'),
  });
}

/** A stored fraction as a whole percent, or undefined unless `x * 100` is within 1e-9 of one. */
function storedPercent(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const percent = Math.round(value * 100);
  return Math.abs(value * 100 - percent) <= 1e-9 ? percent : undefined;
}

/**
 * Reads a stored value field by field: every missing or invalid field falls back to its default
 * (damaged data, older format). Desired retention must be a whole percent and is read normalized
 * (`round(x * 100) / 100`). Never fails.
 */
export function readStoredSettings(stored: unknown): StudySettings {
  const record: Readonly<Record<string, unknown>> =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const percent = storedPercent(record.desiredRetention);
  const integer = (field: Exclude<SettingsField, 'desiredRetention'>) => {
    const value = record[field];
    return inLimits(value, field) ? value : DEFAULT_SETTINGS[field];
  };
  return {
    desiredRetention: inLimits(percent, 'desiredRetention')
      ? percent / 100
      : DEFAULT_SETTINGS.desiredRetention,
    newPerDay: integer('newPerDay'),
    maxReviewsPerDay: integer('maxReviewsPerDay'),
    cutoffHour: integer('cutoffHour'),
  };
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
