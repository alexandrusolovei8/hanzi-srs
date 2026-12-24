import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { thirdPartyLicenses } from './scripts/licenses/plugin.ts';
import { strokeData, STROKE_DATA_DIR } from './scripts/strokeData/plugin.ts';

// The paper colour (src/index.css), so the installed app's bars match the page.
const THEME_COLOR = '#f1f9f3';

// GitHub Pages serves the app from https://<user>.github.io/hanzi-srs/
export default defineConfig({
  base: '/hanzi-srs/',
  plugins: [
    react(),
    tailwindcss(),
    // THIRD_PARTY_LICENSES.txt: the minifier strips licence comments, the file carries them.
    thirdPartyLicenses(),
    // Hanzi Writer stroke data, self-hosted under data/strokes/ (one JSON file per character).
    strokeData(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['favicon.ico', 'icon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Hanzi SRS',
        short_name: 'Hanzi SRS',
        description: 'Chinese vocabulary with spaced repetition and writing practice.',
        lang: 'en',
        theme_color: THEME_COLOR,
        background_color: THEME_COLOR,
        display: 'standalone',
        orientation: 'portrait',
        // start_url and scope default to Vite's `base` (/hanzi-srs/).
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // App shell precache. Stroke data (data/strokes/*.json, ~9,500 files) is not precached: each
        // file is cached on first use (runtimeCaching below; the app also warms the cache with the
        // characters of the user's words, src/platform/strokeData.ts).
        // csv: import templates must download offline too; woff2: the bundled typeface; txt:
        // THIRD_PARTY_LICENSES.txt for the licences screen.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,csv,txt,woff2}'],
        cleanupOutdatedCaches: true,
        // Activate a new version as soon as it is installed. registerType 'autoUpdate' only sets
        // these with injectRegister 'auto'; with 'script-defer' they stay off and the new worker
        // waits until every page of the old one is closed, which an iPhone Home Screen app
        // practically never does (it stayed on a weeks-old version). The app reloads into the new
        // version from the home screen (src/platform/updates.ts, App.tsx).
        skipWaiting: true,
        clientsClaim: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes(`/${STROKE_DATA_DIR}`),
            handler: 'CacheFirst',
            options: {
              cacheName: 'stroke-data',
              // A file never changes for a given hanzi-writer-data version; the cap only bounds
              // storage (a few KB per character).
              expiration: { maxEntries: 6000 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // mcp/ and scripts/ tests start with `// @vitest-environment node` (they run in Node).
    include: ['src/**/*.test.{ts,tsx}', 'mcp/**/*.test.ts', 'scripts/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Coverage gate applies to the core layers (SPEC §9: domain and db >= 80%), importers and the
      // MCP server (both handle untrusted input), and the build scripts.
      include: [
        'src/domain/**/*.ts',
        'src/db/**/*.ts',
        'src/importers/**/*.ts',
        'mcp/**/*.ts',
        'scripts/**/*.ts',
      ],
      exclude: ['**/*.test.ts', '**/test-utils/**'],
      reporter: ['text', 'html'],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});
