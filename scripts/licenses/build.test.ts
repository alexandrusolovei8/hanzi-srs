// @vitest-environment node
// Runs a real production build (with source maps) into a temporary folder and checks the
// generated THIRD_PARTY_LICENSES.txt against what actually ended up in the bundle.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, type Plugin } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bundledPackages,
  EXTRA_PACKAGES,
  LICENSES_FILE,
  listedPackages,
} from './thirdPartyLicenses.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
/** The service worker's packages: Workbox, and idb (IndexedDB helper of workbox-expiration). */
const WORKBOX = EXTRA_PACKAGES.filter((p) => p.name.startsWith('workbox-') || p.name === 'idb').map(
  (p) => p.name,
);

let outDir: string;
/** Module ids of every chunk, as the bundler saw them (recorded by a probe plugin). */
const moduleIds: string[] = [];

/** npm packages named by the `sources` of the given source maps (an independent view of the bundle). */
function packagesInSourceMaps(files: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const file of files) {
    const map = JSON.parse(readFileSync(path.join(outDir, file), 'utf8')) as { sources: string[] };
    for (const source of map.sources) {
      const match = /node_modules\/((?:@[^/]+\/)?[^/]+)/u.exec(source.replaceAll('\\', '/'));
      if (match?.[1] !== undefined) names.add(match[1]);
    }
  }
  return names;
}

function allFiles(): string[] {
  return readdirSync(outDir, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'));
}

beforeAll(async () => {
  outDir = mkdtempSync(path.join(tmpdir(), 'hanzi-build-'));
  const probe: Plugin = {
    name: 'test:record-module-ids',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') moduleIds.push(...item.moduleIds);
      }
    },
  };
  await build({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    plugins: [probe],
    build: { outDir, emptyOutDir: true, sourcemap: true },
  });
}, 240_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

describe('THIRD_PARTY_LICENSES.txt in the production build', () => {
  it('lists exactly the bundled packages plus EXTRA_PACKAGES', () => {
    const listed = listedPackages(readFileSync(path.join(outDir, LICENSES_FILE), 'utf8'));
    const bundled = bundledPackages(moduleIds, path.join(ROOT, 'node_modules'));
    const expected = new Set([...bundled.keys(), ...EXTRA_PACKAGES.map((p) => p.name)]);
    expect(new Set(listed)).toEqual(expected);
    expect(listed).toHaveLength(expected.size); // no package twice
  });

  it('covers every package the app’s source maps name', () => {
    const appMaps = allFiles().filter((f) => f.startsWith('assets/') && f.endsWith('.js.map'));
    const listed = listedPackages(readFileSync(path.join(outDir, LICENSES_FILE), 'utf8'));
    for (const name of packagesInSourceMaps(appMaps)) expect(listed).toContain(name);
  });

  it('lists exactly the Workbox packages the service worker runtime is built from', () => {
    const workboxMaps = allFiles().filter((f) => /^workbox-[^/]+\.js\.map$/u.test(f));
    expect(workboxMaps).toHaveLength(1);
    expect([...packagesInSourceMaps(workboxMaps)].sort()).toEqual([...WORKBOX].sort());
  });

  it('carries the BSD notice of srs-kit and the NOTICE of dexie', () => {
    const text = readFileSync(path.join(outDir, LICENSES_FILE), 'utf8');
    expect(text).toMatch(/@open-spaced-repetition\/srs-kit \S+\nLicense: BSD-3-Clause\n/u);
    expect(text).toContain('Copyright (c) 2026, Open Spaced Repetition contributors');
    expect(text).toMatch(/dexie \S+\nLicense: Apache-2\.0\n[\s\S]*NOTICE:\nDexie\.js\n/u);
  });

  it('is precached by the service worker, so the licences screen works offline', () => {
    const sw = readFileSync(path.join(outDir, 'sw.js'), 'utf8');
    expect(sw).toContain(`"${LICENSES_FILE}"`);
  });
});
