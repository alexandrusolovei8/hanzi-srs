import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  readStoredSettings,
  SETTINGS_LIMITS,
  settingsToInput,
  validateSettings,
  type SettingsField,
  type SettingsInput,
  type StudySettings,
} from './settings.ts';

const VALID: SettingsInput = {
  desiredRetention: 90,
  newPerDay: 20,
  maxReviewsPerDay: 200,
  cutoffHour: 4,
};

const FIELDS: readonly SettingsField[] = [
  'desiredRetention',
  'newPerDay',
  'maxReviewsPerDay',
  'cutoffHour',
];

/** Limits as the user types them (SPEC §5 "Settings" table). */
const LIMITS: { readonly [F in SettingsField]: { min: number; max: number } } = {
  desiredRetention: { min: 70, max: 99 },
  newPerDay: { min: 0, max: 200 },
  maxReviewsPerDay: { min: 0, max: 9999 },
  cutoffHour: { min: 0, max: 23 },
};

/** A stored value as typed (retention as a fraction) → what the app reads. */
function expectSettings(actual: StudySettings, expected: StudySettings) {
  expect(actual.desiredRetention).toBeCloseTo(expected.desiredRetention, 10);
  expect({ ...actual, desiredRetention: 0 }).toEqual({ ...expected, desiredRetention: 0 });
}

describe('settings defaults and limits (SPEC §5 "Settings" table)', () => {
  it('defaults: 90 % retention, 20 new cards, 200 reviews, cutoff 4', () => {
    // SPEC §5 Settings: Default column.
    expectSettings(DEFAULT_SETTINGS, {
      desiredRetention: 0.9,
      newPerDay: 20,
      maxReviewsPerDay: 200,
      cutoffHour: 4,
    });
  });

  it('limits: retention 70–99 %, new 0–200, reviews 0–9999, cutoff 0–23', () => {
    // SPEC §5 Settings: Limits column.
    expect(SETTINGS_LIMITS).toEqual(LIMITS);
  });
});

describe('validateSettings (SPEC §5 "Settings": finite integers within limits)', () => {
  it('accepts the defaults and returns desired retention as a fraction', () => {
    // SPEC §5 Settings: retention is an integer percent, stored as 0.70–0.99.
    const result = validateSettings(VALID);
    if (!result.ok) throw new Error('expected ok');
    expectSettings(result.value, DEFAULT_SETTINGS);
  });

  it.each(FIELDS)('accepts both boundaries of %s', (field) => {
    // SPEC §5 Settings: limits are inclusive.
    for (const value of [LIMITS[field].min, LIMITS[field].max]) {
      const result = validateSettings({ ...VALID, [field]: value });
      expect(result.ok).toBe(true);
    }
  });

  it('converts retention percent to fraction: 70 → 0.70, 85 → 0.85, 99 → 0.99', () => {
    // SPEC §5 Settings: "integer percent 70–99 (stored as 0.70–0.99)".
    for (const [percent, fraction] of [
      [70, 0.7],
      [85, 0.85],
      [99, 0.99],
    ] as const) {
      const result = validateSettings({ ...VALID, desiredRetention: percent });
      if (!result.ok) throw new Error(`expected ok for ${String(percent)}`);
      expect(result.value.desiredRetention).toBeCloseTo(fraction, 10);
    }
  });

  it('keeps the other fields as typed', () => {
    const result = validateSettings({
      desiredRetention: 80,
      newPerDay: 0,
      maxReviewsPerDay: 9999,
      cutoffHour: 23,
    });
    if (!result.ok) throw new Error('expected ok');
    expectSettings(result.value, {
      desiredRetention: 0.8,
      newPerDay: 0,
      maxReviewsPerDay: 9999,
      cutoffHour: 23,
    });
  });

  it.each(FIELDS)(
    'rejects %s below its minimum, above its maximum, non-integer, NaN, ±Infinity and empty',
    (field) => {
      // SPEC §5 Settings: "each field must be a finite integer within its limits"; "Every field
      // is required (an empty input is invalid)".
      const { min, max } = LIMITS[field];
      const invalid = [
        min - 1,
        max + 1,
        min + 0.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        undefined,
      ];
      for (const value of invalid) {
        const result = validateSettings({ ...VALID, [field]: value });
        expect(result, `${field} = ${String(value)}`).toEqual({
          ok: false,
          error: [{ field, min, max }],
        });
      }
    },
  );

  it('reports one error per invalid field, and none for the valid ones', () => {
    // SPEC §5 Settings: "the form shows one message per invalid field".
    const all = validateSettings({
      desiredRetention: 100,
      newPerDay: -1,
      maxReviewsPerDay: undefined,
      cutoffHour: 4.5,
    });
    if (all.ok) throw new Error('expected errors');
    expect([...all.error].sort((a, b) => a.field.localeCompare(b.field))).toEqual(
      [...FIELDS].sort().map((field) => ({ field, ...LIMITS[field] })),
    );

    const two = validateSettings({ ...VALID, newPerDay: 201, cutoffHour: 24 });
    if (two.ok) throw new Error('expected errors');
    expect(two.error.map((e) => e.field).sort()).toEqual(['cutoffHour', 'newPerDay']);
  });
});

describe('settingsToInput (form initial values)', () => {
  it('shows desired retention as an integer percent', () => {
    // SPEC §5 Settings: retention is typed as an integer percent.
    expect(settingsToInput(DEFAULT_SETTINGS)).toEqual(VALID);
    expect(
      settingsToInput({ desiredRetention: 0.85, newPerDay: 5, maxReviewsPerDay: 0, cutoffHour: 0 }),
    ).toEqual({ desiredRetention: 85, newPerDay: 5, maxReviewsPerDay: 0, cutoffHour: 0 });
  });

  it('round-trips through validateSettings', () => {
    const settings: StudySettings = {
      desiredRetention: 0.73,
      newPerDay: 7,
      maxReviewsPerDay: 50,
      cutoffHour: 23,
    };
    const result = validateSettings(settingsToInput(settings));
    if (!result.ok) throw new Error('expected ok');
    expectSettings(result.value, settings);
  });
});

describe('readStoredSettings (SPEC §5 "Settings": field by field, per-field fallback)', () => {
  it('nothing stored = all defaults', () => {
    // SPEC §5 Settings: "Nothing stored = all defaults (the M4a behavior)".
    for (const stored of [undefined, null, 42, 'settings', []]) {
      expectSettings(readStoredSettings(stored), DEFAULT_SETTINGS);
    }
  });

  it('reads a fully valid stored value as it is (retention stored as a fraction)', () => {
    const stored: StudySettings = {
      desiredRetention: 0.85,
      newPerDay: 0,
      maxReviewsPerDay: 9999,
      cutoffHour: 23,
    };
    expectSettings(readStoredSettings({ ...stored }), stored);
    expectSettings(
      readStoredSettings({
        desiredRetention: 0.7,
        newPerDay: 200,
        maxReviewsPerDay: 0,
        cutoffHour: 0,
      }),
      { desiredRetention: 0.7, newPerDay: 200, maxReviewsPerDay: 0, cutoffHour: 0 },
    );
    expect(
      readStoredSettings({ ...DEFAULT_SETTINGS, desiredRetention: 0.99 }).desiredRetention,
    ).toBeCloseTo(0.99, 10);
  });

  it('every missing field falls back to its default, the others are kept', () => {
    // SPEC §5 Settings: "every invalid or missing field falls back to its default".
    expectSettings(readStoredSettings({ newPerDay: 50 }), { ...DEFAULT_SETTINGS, newPerDay: 50 });
    expectSettings(readStoredSettings({ desiredRetention: 0.8, cutoffHour: 0 }), {
      ...DEFAULT_SETTINGS,
      desiredRetention: 0.8,
      cutoffHour: 0,
    });
    expectSettings(readStoredSettings({}), DEFAULT_SETTINGS);
  });

  it('every invalid field falls back to its default, the valid ones are kept', () => {
    // SPEC §5 Settings: damaged data reads field by field.
    expectSettings(
      readStoredSettings({
        desiredRetention: 0.5, // below 0.70
        newPerDay: 30,
        maxReviewsPerDay: 'many',
        cutoffHour: 6,
      }),
      { ...DEFAULT_SETTINGS, newPerDay: 30, cutoffHour: 6 },
    );
    expectSettings(
      readStoredSettings({
        desiredRetention: 0.8,
        newPerDay: 201,
        maxReviewsPerDay: 10.5,
        cutoffHour: 24,
      }),
      { ...DEFAULT_SETTINGS, desiredRetention: 0.8 },
    );
  });

  it.each([
    ['desiredRetention', [0.69, 1, 85, Number.NaN, Number.POSITIVE_INFINITY, '0.9', null]],
    ['newPerDay', [-1, 201, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '20', null]],
    ['maxReviewsPerDay', [-1, 10000, 2.5, Number.NaN, Number.NEGATIVE_INFINITY, '200', null]],
    ['cutoffHour', [-1, 24, 4.5, Number.NaN, Number.POSITIVE_INFINITY, '4', null]],
  ] as const)('an invalid %s reads as its default', (field, values) => {
    const custom: StudySettings = {
      desiredRetention: 0.8,
      newPerDay: 10,
      maxReviewsPerDay: 100,
      cutoffHour: 2,
    };
    for (const value of values) {
      const read = readStoredSettings({ ...custom, [field]: value });
      expectSettings(read, { ...custom, [field]: DEFAULT_SETTINGS[field] });
    }
  });
});

describe('readStoredSettings — stored desired retention must be a whole percent (SPEC §5 "Settings")', () => {
  const custom: StudySettings = {
    desiredRetention: 0.8,
    newPerDay: 10,
    maxReviewsPerDay: 100,
    cutoffHour: 2,
  };

  it('0.85 is valid and is kept', () => {
    // SPEC §5 Settings: "A stored desired retention is valid only if it is a whole percent within
    // the limits (0.85 is …)".
    expectSettings(readStoredSettings({ ...custom, desiredRetention: 0.85 }), {
      ...custom,
      desiredRetention: 0.85,
    });
  });

  it('0.855 is not a whole percent and reads as the default 0.90; other fields are kept', () => {
    // SPEC §5 Settings: "0.855 is not and reads as 0.90".
    expectSettings(readStoredSettings({ ...custom, desiredRetention: 0.855 }), {
      ...custom,
      desiredRetention: 0.9,
    });
  });

  it('every whole percent from 70 to 99 is valid', () => {
    // SPEC §5 Settings: "`x * 100` within 1e-9 of an integer from 70 to 99".
    for (let percent = 70; percent <= 99; percent++) {
      const read = readStoredSettings({ ...custom, desiredRetention: percent / 100 });
      expect(read.desiredRetention, `percent ${String(percent)}`).toBeCloseTo(percent / 100, 10);
    }
  });

  it('x * 100 within 1e-9 of an integer is valid; farther away reads as the default', () => {
    // SPEC §5 Settings: "`x * 100` within 1e-9 of an integer from 70 to 99".
    // 0.7 + 1e-12 → x * 100 ≈ 70 + 1e-10: within 1e-9.
    expect(
      readStoredSettings({ ...custom, desiredRetention: 0.7 + 1e-12 }).desiredRetention,
    ).toBeCloseTo(0.7, 10);
    // 0.99 - 1e-12 → x * 100 ≈ 99 - 1e-10: within 1e-9.
    expect(
      readStoredSettings({ ...custom, desiredRetention: 0.99 - 1e-12 }).desiredRetention,
    ).toBeCloseTo(0.99, 10);
    // 0.85 + 1e-10 → x * 100 ≈ 85 + 1e-8: not within 1e-9.
    expectSettings(readStoredSettings({ ...custom, desiredRetention: 0.85 + 1e-10 }), {
      ...custom,
      desiredRetention: 0.9,
    });
  });

  it('a valid stored retention is read normalized to round(x * 100) / 100, exactly', () => {
    // SPEC §5 Settings: "a valid stored value is read normalized to `round(x * 100) / 100`
    // (0.7 + 1e-12 reads as exactly 0.70)".
    expect(readStoredSettings({ ...custom, desiredRetention: 0.7 + 1e-12 }).desiredRetention).toBe(
      0.7,
    );
    expect(readStoredSettings({ ...custom, desiredRetention: 0.99 - 1e-12 }).desiredRetention).toBe(
      0.99,
    );
    expect(readStoredSettings({ ...custom, desiredRetention: 0.85 + 1e-12 }).desiredRetention).toBe(
      0.85,
    );
    expect(readStoredSettings({ ...custom, desiredRetention: 0.8 - 1e-12 }).desiredRetention).toBe(
      0.8,
    );
  });

  it('normalization keeps the other fields unchanged', () => {
    // SPEC §5 Settings: reading is field by field; only desired retention is normalized.
    expect(readStoredSettings({ ...custom, desiredRetention: 0.7 + 1e-12 })).toEqual({
      ...custom,
      desiredRetention: 0.7,
    });
  });

  it('every whole percent from 70 to 99 reads as exactly round(x * 100) / 100', () => {
    // SPEC §5 Settings: "read normalized to `round(x * 100) / 100`".
    for (let percent = 70; percent <= 99; percent++) {
      const x = percent / 100;
      for (const stored of [x, x + 1e-12, x - 1e-12]) {
        expect(
          readStoredSettings({ ...custom, desiredRetention: stored }).desiredRetention,
          `stored ${String(stored)}`,
        ).toBe(Math.round(stored * 100) / 100);
      }
    }
  });

  it('a whole percent outside 70–99 or a fraction between limits that is not whole reads as the default', () => {
    // SPEC §5 Settings: "a whole percent within the limits"; integer from 70 to 99.
    for (const value of [0.69, 0.695, 0.995, 0.57, 0.8001, 0.751]) {
      expectSettings(readStoredSettings({ ...custom, desiredRetention: value }), {
        ...custom,
        desiredRetention: 0.9,
      });
    }
  });
});
