import { describe, expect, it } from 'vitest';
import { studyDay, validateDaySettings, type DaySettings } from './day.ts';

const HOUR = 3_600_000;
const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const madrid = (cutoffHour = 4): DaySettings => ({ timeZone: 'Europe/Madrid', cutoffHour });

describe('studyDay — cutoff and midnight (Europe/Madrid, winter = UTC+1)', () => {
  it('before the 04:00 cutoff it is still the previous study day', () => {
    // 2026-03-02 03:59 local = 02:59 UTC
    expect(studyDay(utc(2026, 3, 2, 2, 59), madrid())).toEqual({
      key: '2026-03-01',
      start: utc(2026, 3, 1, 3), // 04:00 local
      end: utc(2026, 3, 2, 3),
    });
    // 04:00 local exactly starts the new day
    expect(studyDay(utc(2026, 3, 2, 3), madrid()).key).toBe('2026-03-02');
  });

  it('reviews at 23:59 and 00:01 fall in the same study day with a 04:00 cutoff', () => {
    const before = studyDay(utc(2026, 3, 1, 22, 59), madrid()); // 23:59 local
    const after = studyDay(utc(2026, 3, 1, 23, 1), madrid()); // 00:01 local, next calendar day
    expect(after).toEqual(before);
  });

  it('with a midnight cutoff (0), 23:59 and 00:01 are different days', () => {
    const before = studyDay(utc(2026, 3, 1, 22, 59), madrid(0));
    const after = studyDay(utc(2026, 3, 1, 23, 1), madrid(0));
    expect([before.key, after.key]).toEqual(['2026-03-01', '2026-03-02']);
    expect(after.start).toBe(before.end);
  });
});

describe('studyDay — daylight saving time (Europe/Madrid 2026)', () => {
  it('spring forward (29 Mar, 02:00→03:00): the study day spanning it lasts 23 h', () => {
    const day = studyDay(utc(2026, 3, 28, 12), madrid());
    expect(day.key).toBe('2026-03-28');
    expect(day.start).toBe(utc(2026, 3, 28, 3)); // 04:00 CET
    expect(day.end).toBe(utc(2026, 3, 29, 2)); // 04:00 CEST
    expect(day.end - day.start).toBe(23 * HOUR);
  });

  it('fall back (25 Oct, 03:00→02:00): the study day spanning it lasts 25 h', () => {
    const day = studyDay(utc(2026, 10, 24, 12), madrid());
    expect(day.key).toBe('2026-10-24');
    expect(day.start).toBe(utc(2026, 10, 24, 2)); // 04:00 CEST
    expect(day.end).toBe(utc(2026, 10, 25, 3)); // 04:00 CET
    expect(day.end - day.start).toBe(25 * HOUR);
  });

  it('a cutoff inside the spring-forward gap (02:00 does not exist) moves to 03:00', () => {
    const day = studyDay(utc(2026, 3, 29, 1), madrid(2)); // 03:00 CEST
    expect(day.key).toBe('2026-03-29');
    expect(day.start).toBe(utc(2026, 3, 29, 1));
    expect(studyDay(utc(2026, 3, 29, 0, 59), madrid(2))).toMatchObject({
      key: '2026-03-28',
      end: day.start,
    });
  });

  it('a cutoff inside the fall-back overlap (02:00 happens twice) uses the first 02:00', () => {
    const day = studyDay(utc(2026, 10, 25, 0, 30), madrid(2)); // 02:30 CEST (first pass)
    expect(day.key).toBe('2026-10-25');
    expect(day.start).toBe(utc(2026, 10, 25, 0)); // first 02:00 = 00:00 UTC
    expect(studyDay(utc(2026, 10, 25, 1, 30), madrid(2)).key).toBe('2026-10-25'); // second pass
  });
});

describe('studyDay — time zone changes', () => {
  it('the same instant is a different study day in another zone (travel)', () => {
    const instant = utc(2026, 3, 1, 23); // Shanghai 07:00 on 2 Mar, New York 18:00 on 1 Mar
    expect(studyDay(instant, { timeZone: 'Asia/Shanghai', cutoffHour: 4 }).key).toBe('2026-03-02');
    expect(studyDay(instant, { timeZone: 'America/New_York', cutoffHour: 4 }).key).toBe(
      '2026-03-01',
    );
  });

  it('days are contiguous and contain `now` all year, in zones with odd offsets and DST rules', () => {
    const zones = [
      'Europe/Madrid',
      'America/New_York',
      'Asia/Kolkata', // +05:30
      'America/St_Johns', // -03:30 with DST
      'Australia/Lord_Howe', // 30-minute DST shift
      'Pacific/Auckland', // southern hemisphere DST
    ];
    for (const timeZone of zones) {
      for (const cutoffHour of [0, 2, 4]) {
        const settings = { timeZone, cutoffHour };
        for (let t = utc(2026, 1, 1); t < utc(2027, 1, 1); t += 7 * HOUR) {
          const day = studyDay(t, settings);
          expect(day.start).toBeLessThanOrEqual(t);
          expect(day.end).toBeGreaterThan(t);
          expect(studyDay(day.end, settings).start).toBe(day.end);
          expect(day.end - day.start).toBeGreaterThanOrEqual(23 * HOUR);
          expect(day.end - day.start).toBeLessThanOrEqual(25 * HOUR);
        }
      }
    }
    // ~22k studyDay calls through Intl: well under a second alone, but it can pass the default
    // 5 s when the whole suite runs in parallel under coverage instrumentation.
  }, 30_000);
});

describe('validateDaySettings', () => {
  it('accepts valid settings', () => {
    expect(validateDaySettings(madrid()).ok).toBe(true);
    expect(validateDaySettings({ timeZone: 'UTC', cutoffHour: 0 }).ok).toBe(true);
  });

  it('rejects unknown time zones and cutoff hours outside 0–23', () => {
    expect(validateDaySettings({ timeZone: 'Mars/Olympus', cutoffHour: 4 })).toEqual({
      ok: false,
      error: { kind: 'invalid-time-zone', timeZone: 'Mars/Olympus' },
    });
    for (const cutoffHour of [-1, 24, 1.5, Number.NaN]) {
      expect(validateDaySettings({ ...madrid(), cutoffHour })).toMatchObject({
        ok: false,
        error: { kind: 'invalid-cutoff-hour' },
      });
    }
  });
});
