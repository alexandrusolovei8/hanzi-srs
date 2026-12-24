import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Repositories } from '../../db/repositories/index.ts';
import { heatLevel, weekdayOf, type DayCount, type Statistics } from '../../domain/stats.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';

export interface StatsScreenProps {
  readonly stats: Repositories['stats'];
  readonly timeZone: string;
  readonly onClose: () => void;
}

const LOAD_FAILED = 'Your statistics could not be read from this device.';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A study-day key as text; keys are calendar dates, so they are read and written as UTC. */
function formatDay(key: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    new Date(`${key}T00:00:00Z`),
  );
}

const dayLabel = (key: string) => formatDay(key, { month: 'short', day: 'numeric' });
const plural = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

function Tile({
  label,
  value,
  note,
}: {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-grid-strong bg-paper-raised p-3">
      <dt className="text-sm font-semibold text-ink-soft">{label}</dt>
      <dd className="text-3xl font-bold tracking-tight">{value}</dd>
      <dd className="text-sm text-ink-soft">{note}</dd>
    </div>
  );
}

/** A titled block of the screen. */
function Panel({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="border-b border-grid pb-1 text-lg font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * 12 weeks of activity as squares of a copybook page: a column per week (Monday on top), inked in
 * cinnabar by how much was reviewed. Hovering or tapping a square names its day; the same figures
 * are in a table underneath.
 */
function Heatmap({ activity }: { readonly activity: readonly DayCount[] }) {
  const [picked, setPicked] = useState<DayCount>();
  const max = Math.max(0, ...activity.map((d) => d.count));
  const studied = activity.filter((d) => d.count > 0);
  const total = studied.reduce((sum, d) => sum + d.count, 0);
  const describe = (d: DayCount) => `${dayLabel(d.key)}: ${plural(d.count, 'review')}`;
  const summary = `${plural(total, 'review')} on ${plural(studied.length, 'day')}`;
  const today = activity.at(-1);

  return (
    <>
      <div className="flex gap-2">
        <div aria-hidden="true" className="grid grid-rows-7 gap-[3px] text-xs text-ink-soft">
          {WEEKDAYS.map((name, i) => (
            <span key={name} className="flex items-center">
              {i % 2 === 0 ? name : ''}
            </span>
          ))}
        </div>
        <div
          role="img"
          aria-label={`Review activity, last 12 weeks: ${summary}`}
          className="grid flex-1 grid-flow-col grid-cols-12 grid-rows-7 gap-[3px]"
        >
          {activity.map((d) => (
            <span
              key={d.key}
              data-testid="heat"
              data-level={heatLevel(d.count, max)}
              title={describe(d)}
              onPointerEnter={() => {
                setPicked(d);
              }}
              onClick={() => {
                setPicked(d);
              }}
              className={`heat aspect-square rounded-[3px] ${d === today ? 'outline-2 outline-ink' : ''}`}
              style={{ gridRowStart: weekdayOf(d.key) + 1 }}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-sm text-ink-soft">
        <p aria-live="polite">{picked ? describe(picked) : summary}</p>
        <p aria-hidden="true" className="flex shrink-0 items-center gap-1">
          Less
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} data-level={level} className="heat size-3 rounded-[2px]" />
          ))}
          More
        </p>
      </div>
      {studied.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer touch-manipulation py-2 text-sm font-semibold">
            Show as a table
          </summary>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="text-right">
                  Reviews
                </th>
              </tr>
            </thead>
            <tbody>
              {studied.toReversed().map((d) => (
                <tr key={d.key} className="border-t border-grid">
                  <td>{dayLabel(d.key)}</td>
                  <td className="text-right tabular-nums">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}

/** Scheduled reviews of the next 7 days: one labelled bar per day. */
function Forecast({ forecast }: { readonly forecast: readonly DayCount[] }) {
  const max = Math.max(1, ...forecast.map((d) => d.count));
  return (
    <>
      <ul className="flex flex-col gap-1">
        {forecast.map((d, i) => (
          <li key={d.key} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2">
            <span className="text-sm">
              {i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : formatDay(d.key, { weekday: 'long' })}
            </span>
            <span aria-hidden="true" className="h-3">
              <span
                className="block h-full rounded-r bg-jade"
                style={{ width: `${String((d.count / max) * 100)}%` }}
              />
            </span>
            <span className="text-right text-sm tabular-nums">{d.count}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-soft">
        Cards already scheduled; today includes overdue ones. New cards are not counted.
      </p>
    </>
  );
}

function Content({ data }: { readonly data: Statistics }) {
  return (
    <>
      <dl className="grid grid-cols-2 gap-2">
        <Tile
          label="Current streak"
          value={plural(data.currentStreak, 'day')}
          note={data.totalReviews === 0 ? 'Starts with your first review' : 'Keep it going'}
        />
        <Tile label="Best streak" value={plural(data.bestStreak, 'day')} note="Your record" />
        <Tile
          label="Retention"
          value={
            data.retention === undefined ? '—' : `${String(Math.round(data.retention * 100))}%`
          }
          note={
            data.retention === undefined
              ? 'No reviews of learned cards yet'
              : `${plural(data.retentionReviews, 'review')}, last 30 days`
          }
        />
        <Tile label="Total reviews" value={String(data.totalReviews)} note="All time" />
      </dl>

      <Panel title="Activity">
        <Heatmap activity={data.activity} />
      </Panel>

      <Panel title="Next 7 days">
        <Forecast forecast={data.forecast} />
      </Panel>

      <Panel title="Weak words">
        {data.weakWords.length === 0 ? (
          <p className="text-ink-soft">Nothing is giving you trouble in the last 30 days.</p>
        ) : (
          <ul aria-label="Weak words" className="ruled">
            {data.weakWords.map(({ word, again, lapses }) => (
              <li key={word.id} className="flex items-center gap-3 py-2">
                <span lang="zh-Hans" className="shrink-0 text-3xl">
                  {word.hanzi}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span lang="zh-Latn-pinyin" className="truncate font-semibold">
                    {word.pinyin}
                  </span>
                  <span className="truncate text-ink-soft">{word.meaning}</span>
                </span>
                <span className="shrink-0 text-right text-sm text-ink-soft">
                  <span className="block font-semibold text-pen">{again}× Again</span>
                  {lapses > 0 && plural(lapses, 'lapse')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

/** Streaks, activity, what is coming and the words that keep slipping (all decks). */
export default function StatsScreen({ stats, timeZone, onClose }: StatsScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [data, setData] = useState<Statistics>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    stats.load(timeZone).then(
      (next) => {
        if (!active) return;
        setData(next);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [stats, timeZone, attempt]);

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-5">
      <ScreenHeader title="Statistics" titleId={titleId} onBack={onClose} />
      {failed && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p>{LOAD_FAILED}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
            className="min-h-11 touch-manipulation rounded-lg border border-grid-strong px-4 font-semibold"
          >
            Try again
          </button>
        </div>
      )}
      {!data && !failed && <p role="status">Loading…</p>}
      {data && <Content data={data} />}
    </section>
  );
}
