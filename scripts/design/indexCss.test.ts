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

type Tokens = Record<string, string>;

/** The custom properties declared in the block that starts at `selector {`. */
function block(selector: string): Tokens {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

const light = block('@theme');
const systemDark = block(":root:not([data-theme='light'])");
const forcedDark = block(":root[data-theme='dark']");

/** Relative luminance (WCAG) of an `oklch(L C H)` colour. */
function luminance(value: string): number {
  const [L = 0, C = 0, H = 0] = (/oklch\(([^)]+)\)/.exec(value)?.[1] ?? '')
    .split(/\s+/)
    .map(Number);
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return (
    0.2126 * clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

function contrast(x: string, y: string): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('index.css: colour tokens', () => {
  it('uses the same dark values for the system scheme and the Settings choice', () => {
    expect(forcedDark).toEqual(systemDark);
    expect(Object.keys(forcedDark).length).toBeGreaterThan(10);
  });

  it.each([
    ['light', light],
    ['dark', { ...light, ...forcedDark }],
  ] as const)('keeps text readable (%s): at least 4.5:1', (_, tokens) => {
    const ratio = (fg: string, bg: string) =>
      contrast(tokens[`--color-${fg}`] ?? '', tokens[`--color-${bg}`] ?? '');
    for (const fg of ['ink', 'ink-soft', 'pen', 'jade', 'ochre', 'indigo']) {
      for (const bg of ['paper', 'paper-raised']) {
        expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const bg of ['pen-soft', 'jade-soft', 'ochre-soft', 'indigo-soft']) {
      expect(ratio('ink', bg), `ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of ['primary', 'again', 'hard', 'good', 'easy']) {
      expect(
        contrast('oklch(1 0 0)', tokens[`--color-${bg}`] ?? ''),
        `white on ${bg}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('components: colours come from the tokens', () => {
  it('uses no class of the Tailwind palette and no dark: variant', () => {
    const palette =
      /\b(?:bg|text|border|outline|ring|fill|stroke)-(?:red|neutral|gray|slate|zinc|stone|green|sky|violet|amber|blue|yellow|orange)-\d|\bdark:[a-z[]/;
    const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .filter((f) => palette.test(readFileSync(join(SRC, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
