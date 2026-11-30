// What "today" means for studying. A study day runs from one cutoff (e.g. 04:00 local time) to the
// next, in the user's time zone, so a late-night session still counts as the same day. All day
// arithmetic lives here; it uses Intl (built into browsers and Node), so DST is handled by the
// platform's time-zone database rather than by fixed offsets.
import { err, ok, type Result } from './result.ts';

export interface DaySettings {
  /** IANA time zone, e.g. "Europe/Madrid". */
  readonly timeZone: string;
  /** Local hour (0–23) at which a new study day starts. */
  readonly cutoffHour: number;
}

export const DEFAULT_CUTOFF_HOUR = 4;

/** A study day: [start, end) in epoch ms. Usually 24 h; 23 h or 25 h on DST changes. */
export interface StudyDay {
  /** Local calendar date the study day is named after, "YYYY-MM-DD". */
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

export type DaySettingsError =
  | { readonly kind: 'invalid-time-zone'; readonly timeZone: string }
  | { readonly kind: 'invalid-cutoff-hour'; readonly cutoffHour: number };

export function validateDaySettings(settings: DaySettings): Result<DaySettings, DaySettingsError> {
  const { cutoffHour, timeZone } = settings;
  if (!Number.isInteger(cutoffHour) || cutoffHour < 0 || cutoffHour > 23) {
    return err({ kind: 'invalid-cutoff-hour', cutoffHour });
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return err({ kind: 'invalid-time-zone', timeZone });
  }
  return ok(settings);
}

const MINUTE = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

interface WallTime {
  readonly year: number;
  readonly month: number; // 1–12
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

function wallTime(epochMs: number, timeZone: string): WallTime {
  const parts = { year: 0, month: 1, day: 1, hour: 0, minute: 0 };
  for (const p of formatter(timeZone).formatToParts(epochMs)) {
    if (p.type in parts) parts[p.type as keyof WallTime] = Number(p.value);
  }
  return parts;
}

/** Offset of the zone from UTC at an instant, in ms (e.g. +1 h in Madrid in winter). */
function offsetAt(epochMs: number, timeZone: string): number {
  const w = wallTime(epochMs, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return asUtc - Math.floor(epochMs / MINUTE) * MINUTE;
}

/**
 * The instant of a local wall time. On a DST gap (the wall time does not exist, e.g. 02:00 when
 * clocks jump 02:00→03:00) it is shifted forward by the gap length, so a 02:00 cutoff becomes 03:00
 * (same rule as Temporal's 'compatible'); on an overlap (it happens twice) it is the first one.
 */
function instantOf(w: WallTime, timeZone: string): number {
  const guess = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  // The real instant is within ±14 h of `guess`. Offsets a day before and after cover both sides of
  // any nearby DST transition (zones never change offset twice within 48 h).
  const before = offsetAt(guess - 24 * 3_600_000, timeZone);
  const after = offsetAt(guess + 24 * 3_600_000, timeZone);
  const exact = [guess - before, guess - after]
    .filter((t) => offsetAt(t, timeZone) === guess - t)
    .sort((a, b) => a - b);
  // Gap: no instant has this wall time; using the pre-transition offset shifts it forward.
  return exact[0] ?? guess - before;
}

function addDays(year: number, month: number, day: number, days: number): WallTime {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: 0,
    minute: 0,
  };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** The study day containing `now`. Settings are assumed valid (see validateDaySettings). */
export function studyDay(now: number, settings: DaySettings): StudyDay {
  const local = wallTime(now, settings.timeZone);
  // Before the cutoff, the study day is still the previous calendar date.
  const date = addDays(
    local.year,
    local.month,
    local.day,
    local.hour < settings.cutoffHour ? -1 : 0,
  );
  const next = addDays(date.year, date.month, date.day, 1);
  return {
    key: `${String(date.year)}-${pad(date.month)}-${pad(date.day)}`,
    start: instantOf({ ...date, hour: settings.cutoffHour }, settings.timeZone),
    end: instantOf({ ...next, hour: settings.cutoffHour }, settings.timeZone),
  };
}
