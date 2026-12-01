import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkVitestCommand, isTestFile } from './test-writer-rules.mjs';

test('isTestFile accepts test files under src/', () => {
  assert.equal(isTestFile('src/domain/stats.test.ts'), true);
  assert.equal(isTestFile('src/features/review/ReviewScreen.test.tsx'), true);
});

test('isTestFile rejects everything else', () => {
  for (const path of [
    null,
    'src/domain/stats.ts',
    'vitest.config.test.ts',
    'src/../vite.config.test.ts',
    'src/./a.test.ts',
    '../x.test.ts',
    'src/domain/stats.test.ts.bak',
    'src/domain/test-utils/fakes.ts',
    'src/importers/__fixtures__/a.csv',
  ]) {
    assert.equal(isTestFile(path), false, String(path));
  }
});

test('checkVitestCommand allows test paths and -t "name"', () => {
  for (const command of [
    'npx vitest run src/domain/stats.test.ts',
    'npx vitest run src/a.test.ts src/b/c.test.tsx',
    'npx vitest run src/domain/stats.test.ts -t "counts reviews per word"',
    "npx vitest run src/domain/stats.test.ts -t 'SPEC §5 due today'",
    '  npx vitest run  src/domain/stats.test.ts  ',
  ]) {
    assert.equal(checkVitestCommand(command), null, command);
  }
});

test('checkVitestCommand rejects other flags', () => {
  for (const flag of [
    '--outputFile=x.json',
    '--outputFile x.json',
    '--config vite.config.ts',
    '-c vite.config.ts',
    '--root .',
    '--dir src',
    '--coverage',
    '--coverage.enabled',
    '--coverage.reportsDirectory=src',
    '--reporter=json',
    '--update',
    '-u',
    '--watch',
    '--run',
    '-t=name',
    '-t name',
    '-t',
  ]) {
    const command = `npx vitest run src/a.test.ts ${flag}`;
    assert.notEqual(checkVitestCommand(command), null, command);
  }
});

test('checkVitestCommand rejects other commands, paths and shell tricks', () => {
  for (const command of [
    undefined,
    'npx vitest',
    'npx vitest run',
    'npx vitest run -t "x"',
    'npx vitest src/a.test.ts',
    'npx vitest runx src/a.test.ts',
    'npm test',
    'echo hi > src/a.ts',
    'npx vitest run src/domain/stats.ts',
    'npx vitest run vitest.config.test.ts',
    'npx vitest run src/../x.test.ts',
    'npx vitest run src/a.test.ts && rm -rf src',
    'npx vitest run src/a.test.ts; ls',
    'npx vitest run src/a.test.ts | tee out',
    'npx vitest run src/a.test.ts > out.txt',
    'npx vitest run src/a.test.ts\nrm -rf src',
    'npx vitest run src/a.test.ts -t "$(rm -rf src)"',
    'npx vitest run src/a.test.ts -t "`ls`"',
    'npx vitest run src/a.test.ts -t "a\\"b"',
    'npx vitest run src/a.test.ts -t "a"b',
    "npx vitest run src/a.test.ts -t 'a'&&ls",
    'npx vitest run $(echo src/a.test.ts)',
  ]) {
    assert.notEqual(checkVitestCommand(command), null, String(command));
  }
});
