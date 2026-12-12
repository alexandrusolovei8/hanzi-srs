import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { thirdPartyLicenses } from './scripts/licenses/plugin.ts';

const THEME_COLOR = '#b91c1c';

// GitHub Pages serves the app from https://<user>.github.io/hanzi-srs/
export default defineConfig({
  base: '/hanzi-srs/',
  plugins: [
    react(),
    tailwindcss(),
    // THIRD_PARTY_LICENSES.txt: the minifier strips licence comments, the file carries them.
    thirdPartyLicenses(),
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
        background_color: '#ffffff',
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
        // App shell precache. Dictionary shards and stroke data will be runtime-cached later (M3/M5).
        // csv: import templates must download offline too; txt: THIRD_PARTY_LICENSES.txt for the
        // licences screen.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,csv,txt}'],
        cleanupOutdatedCaches: true,
        // Activate a new version as soon as it is installed. registerType 'autoUpdate' only sets
        // these with injectRegister 'auto'; with 'script-defer' they stay off and the new worker
        // waits until every page of the old one is closed, which an iPhone Home Screen app
        // practically never does (it stayed on a weeks-old version). The app reloads into the new
        // version from the home screen (src/platform/updates.ts, App.tsx).
        skipWaiting: true,
        clientsClaim: true,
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
