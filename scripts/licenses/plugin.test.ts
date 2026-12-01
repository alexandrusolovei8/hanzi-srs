// @vitest-environment node
import path from 'node:path';
import type { ResolvedConfig } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { thirdPartyLicenses } from './plugin.ts';
import { EXTRA_PACKAGES, LICENSES_FILE, listedPackages } from './thirdPartyLicenses.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');

type Hook = (this: unknown, ...args: unknown[]) => void;

describe('thirdPartyLicenses plugin', () => {
  it('runs only on build', () => {
    expect(thirdPartyLicenses().apply).toBe('build');
  });

  it('emits the licences of the chunks’ packages plus EXTRA_PACKAGES', () => {
    const plugin = thirdPartyLicenses();
    (plugin.configResolved as Hook).call({}, { root: ROOT } as ResolvedConfig);
    const emitFile = vi.fn();
    const bundle = {
      'index.js': {
        type: 'chunk',
        moduleIds: [path.join(ROOT, 'node_modules', 'dexie', 'dist', 'dexie.mjs'), '\0vite/x.js'],
      },
      'style.css': { type: 'asset' },
    } as const;
    (plugin.generateBundle as Hook).call({ emitFile }, {}, bundle, false);

    expect(emitFile).toHaveBeenCalledOnce();
    const asset = emitFile.mock.calls[0]?.[0] as { fileName: string; source: string };
    expect(asset.fileName).toBe(LICENSES_FILE);
    expect(listedPackages(asset.source).sort()).toEqual(
      ['dexie', 'vite', ...EXTRA_PACKAGES.map((p) => p.name)].sort(),
    );
  });
});
