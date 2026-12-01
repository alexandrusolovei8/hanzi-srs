// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeNameError, NAME_MAX_LENGTH, validateName } from './names.ts';

describe('validateName', () => {
  it.each(['HSK 1', 'hsk1_greetings', '第一课', 'Lección-3', '_draft', 'COM10', 'console'])(
    'accepts %j',
    (name) => {
      expect(validateName(name)).toEqual({ ok: true, value: name });
    },
  );

  it('trims and applies NFC', () => {
    // "e" + combining acute → "é"
    expect(validateName('  Lecciónes  '.replace('ó', 'ó'))).toEqual({
      ok: true,
      value: 'Lecciónes',
    });
  });

  it.each([
    '../outbox',
    '..',
    'a/b',
    'a\\b',
    'C:evil',
    'deck.csv',
    'file:stream',
    'tab\there',
    'cr\rhere',
    'nul\0byte',
    'wild*card',
    'quote"d',
    'pipe|d',
    'bidi‮abc',
    'zero​width',
    '=1+1',
    '@SUM(A1)',
    '+1',
  ])('rejects %j (characters outside the allowlist)', (name) => {
    expect(validateName(name)).toEqual({ ok: false, error: { kind: 'invalid-characters' } });
  });

  it.each(['CON', 'con', 'Prn', 'AUX', 'nul', 'COM1', 'com9', 'LPT1', 'lpt¹', 'COM²'])(
    'rejects the Windows device name %j',
    (name) => {
      expect(validateName(name)).toEqual({ ok: false, error: { kind: 'reserved', name } });
    },
  );

  it('rejects empty and too long names (length in code points)', () => {
    expect(validateName('   ')).toEqual({ ok: false, error: { kind: 'empty' } });
    expect(validateName('字'.repeat(NAME_MAX_LENGTH)).ok).toBe(true);
    expect(validateName('𠀀'.repeat(NAME_MAX_LENGTH)).ok).toBe(true);
    expect(validateName('a'.repeat(NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      error: { kind: 'too-long', max: NAME_MAX_LENGTH },
    });
  });

  it('describes every error', () => {
    expect(describeNameError({ kind: 'empty' })).toMatch(/empty/);
    expect(describeNameError({ kind: 'too-long', max: 60 })).toMatch(/60/);
    expect(describeNameError({ kind: 'invalid-characters' })).toMatch(/letters/);
    expect(describeNameError({ kind: 'reserved', name: 'CON' })).toMatch(/CON/);
  });
});
