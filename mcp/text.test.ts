// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cleanText } from './text.ts';

describe('cleanText', () => {
  it('keeps ordinary text', () => {
    expect(cleanText('你好 nǐ hǎo', 20)).toBe('你好 nǐ hǎo');
  });

  it('replaces control, bidi, zero-width and line-separator characters with a space', () => {
    expect(cleanText('a\nb\tc‮d​e f\u0000g', 50)).toBe('a b c d e f g');
  });

  it('cuts to the limit in code points and marks the cut', () => {
    expect(cleanText('abcdef', 4)).toBe('abc…');
    expect(cleanText('𠀀𠀀𠀀', 3)).toBe('𠀀𠀀𠀀');
    expect(cleanText('𠀀𠀀𠀀𠀀', 3)).toBe('𠀀𠀀…');
  });
});
