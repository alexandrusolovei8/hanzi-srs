// Builds THIRD_PARTY_LICENSES.txt: the licence of every npm package whose code ends up in the
// build. The minifier strips licence comments from the bundle, so this file (served with the app
// and shown in Settings › Open-source licences) carries the notices that MIT, BSD and Apache
// require when code is redistributed. Runs in Node at build time; never part of the PWA bundle.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Name of the generated file, at the root of `dist/` (served at `<base>THIRD_PARTY_LICENSES.txt`). */
export const LICENSES_FILE = 'THIRD_PARTY_LICENSES.txt';

/**
 * Packages whose code reaches the build outside the app's module graph, so `generateBundle` cannot
 * see them. The single place to keep them: `extraPackages.test.ts` fails if `package-lock.json`
 * has other versions, and the build fails if `node_modules` does.
 *
 * - Workbox: vite-plugin-pwa builds the service worker with workbox-build in a separate bundle
 *   (`dist/workbox-*.js`). Review this list when updating vite-plugin-pwa (MAINTENANCE.md).
 * - Tailwind CSS: its base styles are generated into the CSS file.
 *
 * The stroke data (hanzi-writer-data) is not code and is not listed here: it ships next to its own
 * licence, data/strokes/ARPHICPL.TXT (scripts/strokeData/plugin.ts).
 */
export const EXTRA_PACKAGES: readonly { readonly name: string; readonly version: string }[] = [
  { name: 'workbox-core', version: '7.4.1' },
  { name: 'workbox-precaching', version: '7.4.1' },
  { name: 'workbox-routing', version: '7.4.1' },
  { name: 'workbox-strategies', version: '7.4.1' },
  // Runtime cache of the stroke data (vite.config.ts runtimeCaching: expiration, statuses).
  { name: 'workbox-expiration', version: '7.4.1' },
  { name: 'workbox-cacheable-response', version: '7.4.1' },
  { name: 'idb', version: '7.1.1' }, // used by workbox-expiration
  { name: 'tailwindcss', version: '4.3.5' },
];

/** One package as written to the file. */
export interface PackageLicense {
  readonly name: string;
  readonly version: string;
  /** SPDX expression from package.json, or "UNKNOWN". */
  readonly license: string;
  /** Full LICENSE text, or a copyright notice found in the README when there is no LICENSE. */
  readonly text: string;
  readonly notice?: string | undefined;
}

const NODE_MODULES = '/node_modules/';
/** Rollup/Rolldown mark virtual modules with a leading NUL, e.g. `\0vite/preload-helper.js`. */
const VIRTUAL_PREFIX = '\0';
const PACKAGE_NAME = /^(@[^/]+\/[^/]+|[^@/][^/]*)/u;

/**
 * The npm package a bundled module belongs to, with the folder it lives in, or `undefined` for the
 * app's own files. Virtual modules (`\0<package>/…`, e.g. Vite's preload helper or Rolldown's
 * runtime) belong to the package that generates them, resolved from `nodeModulesDir`.
 * Throws for a virtual module whose package cannot be told, so nothing is silently left out.
 */
export function packageOfModule(
  moduleId: string,
  nodeModulesDir: string,
): { readonly name: string; readonly dir: string } | undefined {
  const id = moduleId.replaceAll('\\', '/');
  if (id.startsWith(VIRTUAL_PREFIX)) {
    const name = PACKAGE_NAME.exec(id.slice(VIRTUAL_PREFIX.length))?.[0];
    if (name === undefined || !id.slice(VIRTUAL_PREFIX.length).includes('/')) {
      throw new Error(
        `Third-party licences: cannot tell which package generated the virtual module ${JSON.stringify(moduleId)}. Teach packageOfModule() in scripts/licenses/thirdPartyLicenses.ts about it.`,
      );
    }
    return { name, dir: path.join(nodeModulesDir, name) };
  }
  const at = id.lastIndexOf(NODE_MODULES);
  if (at === -1) return undefined;
  const name = PACKAGE_NAME.exec(id.slice(at + NODE_MODULES.length))?.[0];
  if (name === undefined) return undefined;
  return { name, dir: id.slice(0, at + NODE_MODULES.length) + name };
}

/** The packages behind a set of bundled module ids, one entry per name (first folder wins). */
export function bundledPackages(
  moduleIds: Iterable<string>,
  nodeModulesDir: string,
): Map<string, string> {
  const found = new Map<string, string>();
  for (const id of moduleIds) {
    const pkg = packageOfModule(id, nodeModulesDir);
    if (pkg && !found.has(pkg.name)) found.set(pkg.name, pkg.dir);
  }
  return found;
}

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/iu;
const NOTICE_FILE = /^notice(\.(md|txt))?$/iu;
const README_FILE = /^readme(\.(md|txt|markdown))?$/iu;
/**
 * Some packages append the licences of their own build tools (e.g. Vite's "Licenses of bundled
 * dependencies"). That code is not in this app's bundle, so the file keeps only the first part.
 */
const BUNDLED_DEPENDENCIES_HEADING = /^#+\s*licen[cs]es of bundled dependencies/imu;
const COPYRIGHT_LINE = /^.*(copyright|\(c\)|©).*\d{4}.*$/imu;

function findFile(dir: string, pattern: RegExp): string | undefined {
  const name = readdirSync(dir).find((f) => pattern.test(f));
  return name === undefined ? undefined : path.join(dir, name);
}

function readText(file: string): string {
  return readFileSync(file, 'utf8').replace(/\r\n?/gu, '\n').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Reads one package's licence from its folder: name, version and licence from package.json, the
 * full LICENSE text (or, without one, the copyright line of its README) and its NOTICE, if any.
 * Throws with a clear message when the package has neither a LICENSE nor a copyright notice, or
 * when `expectedVersion` is given and the installed version differs.
 */
export function readPackageLicense(dir: string, expectedVersion?: string): PackageLicense {
  const manifestFile = path.join(dir, 'package.json');
  if (!existsSync(manifestFile)) {
    throw new Error(`Third-party licences: no package.json in ${dir}. Run npm ci.`);
  }
  const manifest: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (!isRecord(manifest) || typeof manifest.name !== 'string') {
    throw new Error(`Third-party licences: ${manifestFile} has no package name.`);
  }
  const { name } = manifest;
  const version = typeof manifest.version === 'string' ? manifest.version : 'UNKNOWN';
  if (expectedVersion !== undefined && version !== expectedVersion) {
    throw new Error(
      `Third-party licences: ${name} is ${version} in node_modules but EXTRA_PACKAGES in scripts/licenses/thirdPartyLicenses.ts lists ${expectedVersion}. Check that the build still ships it and update the list.`,
    );
  }
  const license = typeof manifest.license === 'string' ? manifest.license : 'UNKNOWN';

  let text: string | undefined;
  const licenseFile = findFile(dir, LICENSE_FILE);
  if (licenseFile !== undefined) {
    const full = readText(licenseFile);
    const cut = BUNDLED_DEPENDENCIES_HEADING.exec(full);
    text = cut ? full.slice(0, cut.index).trim() : full;
  } else {
    const readme = findFile(dir, README_FILE);
    text = readme === undefined ? undefined : COPYRIGHT_LINE.exec(readText(readme))?.[0].trim();
  }
  if (text === undefined || text === '') {
    throw new Error(
      `Third-party licences: ${name}@${version} (${dir}) has no LICENSE file and no copyright notice in its README. Its code is in the bundle, so its licence must ship with the app: find the licence text and add it, or remove the dependency.`,
    );
  }

  const noticeFile = findFile(dir, NOTICE_FILE);
  const notice = noticeFile === undefined ? undefined : readText(noticeFile);
  return { name, version, license, text, notice };
}

const RULE = '='.repeat(80);
const THIN_RULE = '-'.repeat(80);

/** The file's content: a short header, then one block per package, sorted by name. */
export function renderLicenses(packages: readonly PackageLicense[]): string {
  const blocks = [...packages]
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((p) =>
      [
        RULE,
        `${p.name} ${p.version}`,
        `License: ${p.license}`,
        THIN_RULE,
        p.text,
        ...(p.notice === undefined ? [] : ['', 'NOTICE:', p.notice]),
      ].join('\n'),
    );
  return [
    'Hanzi SRS includes code from the following open-source packages.',
    'Their licences and notices are reproduced below.',
    '',
    ...blocks,
    '',
  ].join('\n');
}

/** Package names listed in a generated file (the "<name> <version>" line after each rule). */
export function listedPackages(fileText: string): string[] {
  const lines = fileText.split('\n');
  return lines.flatMap((line, i) => {
    const next = lines.at(i + 1);
    return line === RULE && next !== undefined ? [next.split(' ')[0] ?? ''] : [];
  });
}

/**
 * Everything the file must cover: the packages of the bundled modules plus EXTRA_PACKAGES, read
 * from `nodeModulesDir`. Throws (failing the build) on any package without a licence.
 */
export function collectLicenses(
  moduleIds: Iterable<string>,
  nodeModulesDir: string,
): PackageLicense[] {
  const bundled = bundledPackages(moduleIds, nodeModulesDir);
  const licenses = [...bundled.values()].map((dir) => readPackageLicense(dir));
  for (const extra of EXTRA_PACKAGES) {
    if (bundled.has(extra.name)) continue;
    licenses.push(readPackageLicense(path.join(nodeModulesDir, extra.name), extra.version));
  }
  return licenses;
}
