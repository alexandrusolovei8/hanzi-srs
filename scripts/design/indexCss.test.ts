// @vitest-environment node
// Checks on src/index.css that a component test cannot make (jsdom applies no stylesheet).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../../src');
const css = readFileSync(join(SRC, 'index.css'), 'utf8');

/** Every literal lang="…" in the app's components. */
function langsInComponents(): string[] {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'),
  );
  const langs = files.flatMap((f) =>
    [...readFileSync(join(SRC, f), 'utf8').matchAll(/lang="([^"]+)"/g)].map((m) => m[1]),
  );
  return [...new Set(langs)];
}

describe('index.css: the Kai face for hanzi', () => {
  const selectors = /((?::lang\([\w-]+\),?\s*)+)\{\s*font-family: var\(--font-hanzi\)/.exec(
    css,
  )?.[1];
  const covered = [...(selectors ?? '').matchAll(/:lang\(([\w-]+)\)/g)].map((m) => m[1]);
  /** :lang(x) matches x and x-…, never a sibling tag: zh-Hans does not match zh-CN. */
  const matches = (lang: string) => covered.some((c) => lang === c || lang.startsWith(`${c}-`));

  it('covers every Chinese language tag the components use', () => {
    const chinese = langsInComponents().filter((l) => l.startsWith('zh') && !l.includes('Latn'));
    expect(chinese).toEqual(expect.arrayContaining(['zh-Hans', 'zh-CN']));
    expect(chinese.filter((l) => !matches(l))).toEqual([]);
  });

  it('leaves pinyin in the Latin face', () => {
    expect(matches('zh-Latn-pinyin')).toBe(false);
    expect(css).toMatch(/:lang\(zh-Latn\) \{\s*font-family: var\(--font-sans\)/);
  });
});
