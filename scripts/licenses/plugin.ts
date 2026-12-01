import path from 'node:path';
import type { Plugin } from 'vite';
import { collectLicenses, LICENSES_FILE, renderLicenses } from './thirdPartyLicenses.ts';

/**
 * Emits THIRD_PARTY_LICENSES.txt next to index.html on `vite build`: the licences of every package
 * in the bundle (from the chunks' module ids) plus EXTRA_PACKAGES. A package without a licence
 * fails the build. The service worker precaches it (`txt` in the Workbox glob), so the in-app
 * licences screen works offline.
 */
export function thirdPartyLicenses(): Plugin {
  let nodeModulesDir = '';
  return {
    name: 'hanzi-srs:third-party-licenses',
    apply: 'build',
    configResolved(config) {
      nodeModulesDir = path.join(config.root, 'node_modules');
    },
    generateBundle(_options, bundle) {
      const moduleIds = Object.values(bundle).flatMap((item) =>
        item.type === 'chunk' ? item.moduleIds : [],
      );
      this.emitFile({
        type: 'asset',
        fileName: LICENSES_FILE,
        source: renderLicenses(collectLicenses(moduleIds, nodeModulesDir)),
      });
    },
  };
}
