import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';

/** Node built-ins the MCP server must not use. */
const MCP_FORBIDDEN_MODULES = [
  'child_process',
  'cluster',
  'dgram',
  'dns',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'tls',
  'vm',
  'worker_threads',
];
const MCP_FORBIDDEN_MESSAGE =
  'The MCP server only reads and writes files: no processes, network or code evaluation.';

export default defineConfig([
  globalIgnores(['dist', 'dev-dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      reactHooks.configs.flat['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // Allow `const { removed, ...rest } = obj` to omit a property immutably.
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    // The PWA never reaches the MCP server or Node built-ins (keeps them out of the bundle).
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/mcp/**'], message: 'src/ must not import the MCP server (mcp/).' },
            { regex: '^node:', message: 'src/ runs in the browser: no Node built-ins.' },
          ],
        },
      ],
    },
  },
  {
    // MCP server (Node, stdio). It reads and writes files only: no processes, network or code
    // evaluation (docs/mcp-security.md), and it reuses pure code from src/ only.
    files: ['mcp/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: MCP_FORBIDDEN_MODULES.flatMap((name) => [
            { name, message: MCP_FORBIDDEN_MESSAGE },
            { name: `node:${name}`, message: MCP_FORBIDDEN_MESSAGE },
          ]),
          patterns: [
            {
              group: [
                '**/src/db/repositories/**',
                '**/src/features/**',
                'dexie',
                'react',
                'react-*',
              ],
              message: 'mcp/ reuses pure code only (domain, backup validation, importers).',
            },
          ],
        },
      ],
    },
  },
  {
    // The stdio smoke test starts the server as a child process (and only that test may).
    files: ['mcp/**/*.smoke.test.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Build-time Node scripts (e.g. the third-party licences file). Never imported by src/.
    files: ['scripts/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Claude Code hook scripts: plain Node ESM.
    files: ['.claude/hooks/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  // Must stay last: turns off stylistic rules that conflict with Prettier.
  prettier,
]);
