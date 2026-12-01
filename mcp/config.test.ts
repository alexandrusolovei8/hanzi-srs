// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig } from './config.ts';

const ABSOLUTE = path.resolve('synthetic-data');

describe('readConfig', () => {
  it('reads the data folder and falls back to the system time zone', () => {
    expect(readConfig({ HANZI_DATA_DIR: ABSOLUTE }, 'Europe/Madrid')).toEqual({
      ok: true,
      value: { dataDir: ABSOLUTE, timeZone: 'Europe/Madrid' },
    });
  });

  it('prefers HANZI_TIME_ZONE over the system time zone', () => {
    const config = readConfig(
      { HANZI_DATA_DIR: ABSOLUTE, HANZI_TIME_ZONE: 'Asia/Shanghai' },
      'Europe/Madrid',
    );
    expect(config.ok && config.value.timeZone).toBe('Asia/Shanghai');
  });

  it.each([
    ['missing', {}],
    ['blank', { HANZI_DATA_DIR: '  ' }],
    ['relative', { HANZI_DATA_DIR: 'data' }],
    ['with a NUL byte', { HANZI_DATA_DIR: `${ABSOLUTE}\0x` }],
  ])('rejects a %s data folder', (_, env) => {
    const config = readConfig(env, 'Europe/Madrid');
    expect(config.ok).toBe(false);
    expect(!config.ok && config.error).toContain('HANZI_DATA_DIR');
  });

  it('rejects an invalid time zone', () => {
    const config = readConfig({ HANZI_DATA_DIR: ABSOLUTE, HANZI_TIME_ZONE: 'Mars/Base' }, 'UTC');
    expect(!config.ok && config.error).toContain('Mars/Base');
  });
});
