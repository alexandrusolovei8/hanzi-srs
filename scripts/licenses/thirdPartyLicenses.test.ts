// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LICENSES_FILE_NAME } from '../../src/platform/licensesFile.ts';
import {
  bundledPackages,
  collectLicenses,
  EXTRA_PACKAGES,
  LICENSES_FILE,
  listedPackages,
  packageOfModule,
  readPackageLicense,
  renderLicenses,
} from './thirdPartyLicenses.ts';

let root: string;
let nodeModules: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'licenses-'));
  nodeModules = path.join(root, 'node_modules');
  mkdirSync(nodeModules);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Writes a synthetic package into node_modules and returns its folder. */
function fakePackage(
  name: string,
  files: Record<string, string>,
  manifest: Record<string, unknown> = { name, version: '1.0.0', license: 'MIT' },
): string {
  const dir = path.join(nodeModules, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  return dir;
}

describe('LICENSES_FILE', () => {
  it('is the name the app loads (src/ cannot import scripts/, so the name is kept twice)', () => {
    expect(LICENSES_FILE).toBe(LICENSES_FILE_NAME);
  });
});

describe('packageOfModule', () => {
  it('finds the package of a file in node_modules, with Windows or POSIX separators', () => {
    expect(packageOfModule('C:\\app\\node_modules\\dexie\\dist\\dexie.mjs', 'x')).toEqual({
      name: 'dexie',
      dir: 'C:/app/node_modules/dexie',
    });
    expect(packageOfModule('/app/node_modules/react/index.js', 'x')?.name).toBe('react');
  });

  it('keeps the scope of a scoped package', () => {
    expect(
      packageOfModule('/app/node_modules/@open-spaced-repetition/srs-kit/dist/index.mjs', 'x'),
    ).toEqual({
      name: '@open-spaced-repetition/srs-kit',
      dir: '/app/node_modules/@open-spaced-repetition/srs-kit',
    });
  });

  it('uses the innermost node_modules for a nested copy', () => {
    expect(packageOfModule('/app/node_modules/a/node_modules/b/index.js', 'x')).toEqual({
      name: 'b',
      dir: '/app/node_modules/a/node_modules/b',
    });
  });

  it('gives a virtual module to the package that generates it', () => {
    expect(packageOfModule('\0vite/preload-helper.js', '/nm')).toEqual({
      name: 'vite',
      dir: path.join('/nm', 'vite'),
    });
    expect(packageOfModule('\0rolldown/runtime.js', '/nm')?.name).toBe('rolldown');
  });

  it('treats the app’s own files as not third-party', () => {
    expect(packageOfModule('C:/app/src/main.tsx', 'x')).toBeUndefined();
    expect(packageOfModule('/app/index.html', 'x')).toBeUndefined();
  });

  it('fails clearly on a virtual module whose package cannot be told', () => {
    expect(() => packageOfModule('\0commonjsHelpers.js', 'x')).toThrow(
      /cannot tell which package generated the virtual module/u,
    );
  });
});

describe('bundledPackages', () => {
  it('lists each package once, ignoring the app’s own modules', () => {
    const found = bundledPackages(
      [
        '/app/node_modules/react/index.js',
        '/app/node_modules/react/cjs/react.production.js',
        '/app/src/App.tsx',
        '\0vite/preload-helper.js',
      ],
      '/nm',
    );
    expect([...found.keys()]).toEqual(['react', 'vite']);
  });
});

describe('readPackageLicense', () => {
  it('reads name, version, licence and the full LICENSE text', () => {
    const dir = fakePackage('lib', {
      LICENSE: 'MIT License\r\n\r\nCopyright (c) 2020 Someone\r\n',
    });
    expect(readPackageLicense(dir)).toEqual({
      name: 'lib',
      version: '1.0.0',
      license: 'MIT',
      text: 'MIT License\n\nCopyright (c) 2020 Someone',
      notice: undefined,
    });
  });

  it('accepts LICENSE.md, LICENCE and COPYING, in any case', () => {
    for (const file of ['license.md', 'LICENCE', 'COPYING.txt']) {
      const dir = fakePackage(`lib-${file}`, { [file]: `text of ${file}` });
      expect(readPackageLicense(dir).text).toBe(`text of ${file}`);
    }
  });

  it('adds the NOTICE file when there is one', () => {
    const dir = fakePackage('apache', { LICENSE: 'Apache License', NOTICE: 'Apache lib\n(c) Me' });
    expect(readPackageLicense(dir).notice).toBe('Apache lib\n(c) Me');
  });

  it('drops the licences a package appends for its own build tools', () => {
    const dir = fakePackage('tool', {
      'LICENSE.md':
        '# Core license\nMIT, (c) 2019 Tool\n\n# Licenses of bundled dependencies\nlots',
    });
    expect(readPackageLicense(dir).text).toBe('# Core license\nMIT, (c) 2019 Tool');
  });

  it('falls back to the copyright line of the README when there is no LICENSE', () => {
    const dir = fakePackage('readme-only', {
      'README.md': '# readme-only\n\nUsage…\n\nCopyright © 2021 Jane Doe. MIT licensed.\n',
    });
    expect(readPackageLicense(dir).text).toBe('Copyright © 2021 Jane Doe. MIT licensed.');
  });

  it('fails the build when a package has neither a LICENSE nor a copyright notice', () => {
    const dir = fakePackage('bare', { 'README.md': '# bare\nNo notice here.' });
    expect(() => readPackageLicense(dir)).toThrow(
      /bare@1\.0\.0 .* has no LICENSE file and no copyright notice/u,
    );
  });

  it('fails when the installed version differs from the expected one', () => {
    const dir = fakePackage('pinned', { LICENSE: 'MIT' });
    expect(() => readPackageLicense(dir, '2.0.0')).toThrow(
      /pinned is 1\.0\.0 in node_modules but EXTRA_PACKAGES .* lists 2\.0\.0/u,
    );
  });

  it('fails clearly when the package is not installed', () => {
    expect(() => readPackageLicense(path.join(nodeModules, 'missing'))).toThrow(
      /no package\.json .* Run npm ci/u,
    );
  });

  it('marks a missing version or licence field as UNKNOWN', () => {
    const dir = fakePackage('loose', { LICENSE: 'text' }, { name: 'loose' });
    expect(readPackageLicense(dir)).toMatchObject({ version: 'UNKNOWN', license: 'UNKNOWN' });
  });

  it('rejects a package.json without a name', () => {
    const dir = fakePackage('nameless', { LICENSE: 'text' }, { version: '1.0.0' });
    expect(() => readPackageLicense(dir)).toThrow(/has no package name/u);
  });
});

describe('renderLicenses and listedPackages', () => {
  it('writes one block per package, sorted, with licence text and notice', () => {
    const text = renderLicenses([
      { name: 'zeta', version: '2.0.0', license: 'MIT', text: 'Z licence' },
      {
        name: 'alpha',
        version: '1.0.0',
        license: 'Apache-2.0',
        text: 'A licence',
        notice: 'A notice',
      },
    ]);
    expect(text).toContain('alpha 1.0.0\nLicense: Apache-2.0\n');
    expect(text).toContain('A licence\n\nNOTICE:\nA notice');
    expect(text.indexOf('alpha 1.0.0')).toBeLessThan(text.indexOf('zeta 2.0.0'));
    expect(text).not.toContain('Z licence\n\nNOTICE');
    expect(listedPackages(text)).toEqual(['alpha', 'zeta']);
  });
});

describe('collectLicenses', () => {
  it('covers the bundled packages plus EXTRA_PACKAGES at their pinned versions', () => {
    fakePackage('react', { LICENSE: 'MIT react' });
    for (const extra of EXTRA_PACKAGES) {
      fakePackage(extra.name, { LICENSE: `MIT ${extra.name}` }, { ...extra, license: 'MIT' });
    }
    const names = collectLicenses(
      [path.join(nodeModules, 'react', 'index.js'), path.join(root, 'src', 'main.tsx')],
      nodeModules,
    ).map((p) => p.name);
    expect(names).toEqual(['react', ...EXTRA_PACKAGES.map((p) => p.name)]);
  });
});
