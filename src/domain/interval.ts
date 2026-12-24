const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30.44 * DAY;
const YEAR = 365.25 * DAY;

/** One decimal at most, without a trailing ".0": 2, 1.5. */
const short = (n: number) => String(Math.round(n * 10) / 10);

/** A scheduling interval as the grade buttons show it: "<1m", "10m", "5h", "4d", "2.3mo", "1.5y". */
export function formatInterval(ms: number): string {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.round(ms / HOUR);
  if (hours < 24) return `${String(hours)}h`;
  const days = Math.round(ms / DAY);
  if (days < 30) return `${String(days)}d`;
  if (ms < YEAR) return `${short(ms / MONTH)}mo`;
  return `${short(ms / YEAR)}y`;
}
