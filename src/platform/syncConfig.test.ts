import { describe, expect, it } from 'vitest';
import { readSyncConfig } from './syncConfig.ts';

describe('readSyncConfig', () => {
  it('reads the URL and key, trimming spaces and a trailing slash', () => {
    expect(
      readSyncConfig({
        VITE_SUPABASE_URL: ' https://abcd.supabase.co/ ',
        VITE_SUPABASE_PUBLISHABLE_KEY: ' sb_publishable_x ',
      }),
    ).toEqual({ url: 'https://abcd.supabase.co', publishableKey: 'sb_publishable_x' });
  });

  it('turns sync off when a value is missing, empty or the URL is not https', () => {
    expect(readSyncConfig({})).toBeUndefined();
    expect(
      readSyncConfig({
        VITE_SUPABASE_URL: 'https://a.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: '',
      }),
    ).toBeUndefined();
    expect(
      readSyncConfig({
        VITE_SUPABASE_URL: 'http://a.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'k',
      }),
    ).toBeUndefined();
    expect(
      readSyncConfig({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' }),
    ).toBeUndefined();
  });

  it('is off in the test build (no variables set)', () => {
    expect(readSyncConfig()).toBeUndefined();
  });
});
