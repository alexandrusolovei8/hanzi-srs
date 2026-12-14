// Hanzi Writer stroke data (hanzi-writer-data, Arphic Public License), self-hosted under
// `<base>data/strokes/<character>.json` by the build (scripts/strokeData/plugin.ts) and cached by
// the service worker on first use (runtime cache "stroke-data", vite.config.ts). Never bundled.

/** One character's stroke data, as Hanzi Writer reads it. */
export interface StrokeData {
  readonly strokes: readonly string[];
  readonly medians: readonly (readonly (readonly number[])[])[];
}

export type FetchLike = (url: string) => Promise<Pick<Response, 'ok' | 'json'>>;

/** Folder of the stroke files, under Vite's `base`. */
export const STROKE_DATA_PATH = 'data/strokes/';

export function strokeDataUrl(character: string, base: string = import.meta.env.BASE_URL): string {
  return `${base}${STROKE_DATA_PATH}${encodeURIComponent(character)}.json`;
}

function isStrokeData(value: unknown): value is StrokeData {
  if (typeof value !== 'object' || value === null) return false;
  const { strokes, medians } = value as Record<string, unknown>;
  return (
    Array.isArray(strokes) &&
    strokes.length > 0 &&
    strokes.every((s) => typeof s === 'string') &&
    Array.isArray(medians) &&
    medians.length === strokes.length
  );
}

/**
 * The stroke data of one character, or `undefined` when there is none: a character outside the
 * data set (404), or offline before the character was ever cached. Never throws.
 */
export async function loadStrokeData(
  character: string,
  fetchFn: FetchLike = (url) => fetch(url),
): Promise<StrokeData | undefined> {
  try {
    const response = await fetchFn(strokeDataUrl(character));
    if (!response.ok) return undefined;
    const data: unknown = await response.json();
    return isStrokeData(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

/** How many files are requested at once while warming the cache. */
const PREFETCH_CONCURRENCY = 4;

/**
 * Requests the stroke files of the given characters so the service worker caches them and the
 * stroke-order hint works offline later. Best effort and quiet: skipped offline, failures ignored.
 * Already cached files are served by the service worker without touching the network.
 */
export async function prefetchStrokeData(
  characters: readonly string[],
  fetchFn: FetchLike = (url) => fetch(url),
  online: () => boolean = () => globalThis.navigator.onLine,
): Promise<void> {
  if (!online()) return;
  const queue = [...new Set(characters)];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      try {
        await fetchFn(strokeDataUrl(next));
      } catch {
        // Offline meanwhile or a missing file: the hint says so when it is opened.
      }
    }
  };
  await Promise.all(Array.from({ length: PREFETCH_CONCURRENCY }, worker));
}
