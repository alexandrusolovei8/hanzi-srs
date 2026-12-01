// The third-party licences file written by the build (scripts/licenses/). It is precached by the
// service worker, so `fetch` gets it offline too.
import { LICENSES_FILE_NAME } from './licensesFile.ts';

export { LICENSES_FILE_NAME };

/** Reads the licences text served next to index.html. Rejects if it cannot be loaded. */
export async function loadLicenses(
  baseUrl: string = import.meta.env.BASE_URL,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchFn(`${baseUrl}${LICENSES_FILE_NAME}`);
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  return response.text();
}
