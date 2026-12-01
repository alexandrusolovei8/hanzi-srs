// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXTRA_PACKAGES } from './thirdPartyLicenses.ts';

/** `packages` of package-lock.json (lockfile v3): "node_modules/<name>" → { version }. */
function lockedVersions(): Map<string, string> {
  const lock = JSON.parse(
    readFileSync(path.resolve(import.meta.dirname, '../../package-lock.json'), 'utf8'),
  ) as { packages: Record<string, { version?: string }> };
  const versions = new Map<string, string>();
  for (const [key, value] of Object.entries(lock.packages)) {
    if (key.startsWith('node_modules/') && value.version !== undefined) {
      versions.set(key.slice('node_modules/'.length), value.version);
    }
  }
  return versions;
}

describe('EXTRA_PACKAGES', () => {
  // Their code reaches the build outside the app's module graph, so a version bump in the
  // lockfile (e.g. updating vite-plugin-pwa) must be reviewed here by hand.
  it.each(EXTRA_PACKAGES)('$name is $version in package-lock.json', ({ name, version }) => {
    expect(lockedVersions().get(name)).toBe(version);
  });
});
