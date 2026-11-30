import { describe, expect, it, vi } from 'vitest';
import { requestPersistentStorage } from './storage.ts';

describe('requestPersistentStorage', () => {
  it('returns true without asking again when storage is already persistent', async () => {
    const persist = vi.fn(() => Promise.resolve(true));
    expect(
      await requestPersistentStorage({ persisted: () => Promise.resolve(true), persist }),
    ).toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it('returns what the browser grants', async () => {
    const persisted = () => Promise.resolve(false);
    expect(
      await requestPersistentStorage({ persisted, persist: () => Promise.resolve(true) }),
    ).toBe(true);
    expect(
      await requestPersistentStorage({ persisted, persist: () => Promise.resolve(false) }),
    ).toBe(false);
  });

  it('never throws: missing API or a failing call reads as not persistent', async () => {
    expect(await requestPersistentStorage(undefined)).toBe(false);
    expect(await requestPersistentStorage({})).toBe(false);
    expect(await requestPersistentStorage({ persist: () => Promise.reject(new Error('x')) })).toBe(
      false,
    );
  });
});
