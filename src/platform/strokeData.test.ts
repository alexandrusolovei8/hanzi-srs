import { describe, expect, it, vi } from 'vitest';
import { loadStrokeData, prefetchStrokeData, strokeDataUrl, type FetchLike } from './strokeData.ts';

const DATA = {
  strokes: ['M 0 0 L 1 1'],
  medians: [
    [
      [0, 0],
      [1, 1],
    ],
  ],
};

const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

describe('strokeDataUrl', () => {
  it('points at the self-hosted file under the base, character percent-encoded', () => {
    expect(strokeDataUrl('好', '/hanzi-srs/')).toBe('/hanzi-srs/data/strokes/%E5%A5%BD.json');
  });
});

describe('loadStrokeData', () => {
  it('returns the data of a character', async () => {
    const fetchFn = vi.fn<FetchLike>(() => ok(DATA));
    expect(await loadStrokeData('好', fetchFn)).toEqual(DATA);
    expect(fetchFn).toHaveBeenCalledWith(strokeDataUrl('好'));
  });

  it('returns undefined for a missing file, a network error or malformed data', async () => {
    const notFound: FetchLike = () =>
      Promise.resolve({ ok: false, json: () => Promise.reject(new Error('no body')) });
    expect(await loadStrokeData('好', notFound)).toBeUndefined();
    expect(
      await loadStrokeData('好', () => Promise.reject(new TypeError('offline'))),
    ).toBeUndefined();
    for (const bad of [
      null,
      'x',
      {},
      { strokes: [], medians: [] },
      { strokes: [1], medians: [[]] },
      { strokes: ['M'], medians: [] },
    ]) {
      expect(await loadStrokeData('好', () => ok(bad))).toBeUndefined();
    }
    const badJson: FetchLike = () =>
      Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError('bad json')) });
    expect(await loadStrokeData('好', badJson)).toBeUndefined();
  });
});

describe('prefetchStrokeData', () => {
  it('requests each character once and ignores failures', async () => {
    const fetchFn = vi.fn<FetchLike>((url) =>
      url.includes('%E5%A5%BD') ? Promise.reject(new TypeError('offline')) : ok(DATA),
    );
    await prefetchStrokeData(['你', '好', '你', '们', '一', '二'], fetchFn, () => true);
    expect(fetchFn).toHaveBeenCalledTimes(5);
    expect(new Set(fetchFn.mock.calls.map(([url]) => url)).size).toBe(5);
  });

  it('does nothing offline', async () => {
    const fetchFn = vi.fn<FetchLike>(() => ok(DATA));
    await prefetchStrokeData(['你'], fetchFn, () => false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
