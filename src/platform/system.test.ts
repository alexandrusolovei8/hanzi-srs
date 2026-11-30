import { describe, expect, it } from 'vitest';
import { validateDaySettings } from '../domain/day.ts';
import { systemClock, systemRandom, systemTimeZone, uuid } from './system.ts';

describe('platform implementations', () => {
  it('uuid returns RFC 4122 v4 ids', () => {
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuid()).not.toBe(uuid());
  });

  it('systemClock returns the current epoch ms', () => {
    const before = Date.now();
    const now = systemClock.now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('systemRandom returns numbers in [0, 1)', () => {
    for (let i = 0; i < 100; i++) {
      const value = systemRandom();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('systemTimeZone returns a valid IANA zone', () => {
    expect(validateDaySettings({ timeZone: systemTimeZone(), cutoffHour: 4 }).ok).toBe(true);
  });
});
