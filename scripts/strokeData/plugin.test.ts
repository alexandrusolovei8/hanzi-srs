// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { STROKE_DATA_DIR, strokeDataFiles } from './plugin.ts';

describe('strokeDataFiles', () => {
  it('ships the character files and the licence, nothing else', () => {
    expect(
      strokeDataFiles([
        '好.json',
        'ARPHICPL.TXT',
        'package.json',
        'index.js',
        'README.md',
        '../x.json',
        'a/b.json',
      ]),
    ).toEqual(['ARPHICPL.TXT', '好.json']);
  });

  it('serves the folder the app reads from (STROKE_DATA_PATH in src/platform/strokeData.ts)', () => {
    expect(STROKE_DATA_DIR).toBe('data/strokes/');
  });
});
