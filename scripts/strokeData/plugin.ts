// Self-hosts Hanzi Writer's stroke data (hanzi-writer-data, Arphic Public License) with the app:
// one JSON file per character under `<base>data/strokes/`, plus the licence, unmodified. Build:
// emitted as assets (the service worker caches each file on first use; only the licence is
// precached). Dev: served straight from node_modules. Runs in Node; never part of the PWA bundle.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Must match STROKE_DATA_PATH in src/platform/strokeData.ts. */
export const STROKE_DATA_DIR = 'data/strokes/';
export const STROKE_DATA_PACKAGE = 'hanzi-writer-data';
export const STROKE_DATA_LICENSE = 'ARPHICPL.TXT';

/** The files to ship from the package folder: every character file and the licence. */
export function strokeDataFiles(names: readonly string[]): string[] {
  return names
    .filter((n) => n === STROKE_DATA_LICENSE || /^[^/\\]+\.json$/u.test(n))
    .filter((n) => n !== 'package.json')
    .sort();
}

export function strokeData(): Plugin {
  let packageDir = '';
  let base = '/';
  return {
    name: 'hanzi-srs:stroke-data',
    configResolved(config) {
      packageDir = path.join(config.root, 'node_modules', STROKE_DATA_PACKAGE);
      base = config.base;
    },
    generateBundle() {
      const files = strokeDataFiles(readdirSync(packageDir));
      if (!files.includes(STROKE_DATA_LICENSE)) {
        throw new Error(`Stroke data: ${STROKE_DATA_LICENSE} is missing from ${packageDir}.`);
      }
      for (const name of files) {
        this.emitFile({
          type: 'asset',
          fileName: `${STROKE_DATA_DIR}${name}`,
          source: readFileSync(path.join(packageDir, name)),
        });
      }
    },
    configureServer(server) {
      const prefix = `${base}${STROKE_DATA_DIR}`;
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        if (!url.startsWith(prefix)) {
          next();
          return;
        }
        const name = decodeURIComponent(url.slice(prefix.length));
        if (!strokeDataFiles([name]).includes(name)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        try {
          const body = readFileSync(path.join(packageDir, name));
          res.setHeader('Content-Type', name.endsWith('.json') ? 'application/json' : 'text/plain');
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
  };
}
