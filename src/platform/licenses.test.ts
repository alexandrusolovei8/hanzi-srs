import { describe, expect, it, vi } from 'vitest';
import { LICENSES_FILE_NAME, loadLicenses } from './licenses.ts';

describe('loadLicenses', () => {
  it('reads THIRD_PARTY_LICENSES.txt next to index.html', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('licence text')));
    await expect(loadLicenses('/hanzi-srs/', fetchFn)).resolves.toBe('licence text');
    expect(fetchFn).toHaveBeenCalledWith(`/hanzi-srs/${LICENSES_FILE_NAME}`);
  });

  it('uses the app base URL by default', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(new Response('x')));
    await loadLicenses(undefined, fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}${LICENSES_FILE_NAME}`);
  });

  it('rejects when the file is missing (e.g. the dev server, which does not generate it)', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('Not found', { status: 404 })),
    );
    await expect(loadLicenses('/', fetchFn)).rejects.toThrow('HTTP 404');
  });
});
