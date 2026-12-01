// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pinyinProTool } from '../src/importers/enrich/pinyinTool.ts';
import { csvImporter } from '../src/importers/csv/csvImporter.ts';
import { decodeUtf8 } from '../src/importers/decode.ts';
import { buildPreview } from '../src/importers/preview.ts';
import { buildCsv, cellProblem } from './csv.ts';

describe('cellProblem', () => {
  it.each(['=1+1', '+86 phone', '-ish', '@SUM(A1)', '\t=1', '\r=1', ' =1', '  @x'])(
    'flags %j as a formula',
    (value) => {
      expect(cellProblem(value)).toBe('formula');
    },
  );

  it.each(['a\nb', 'a\u202Eb', 'a\u200Bb', 'a\u0000b', 'a\u2028b'])(
    'flags %j as invisible',
    (value) => {
      expect(cellProblem(value)).toBe('invisible');
    },
  );

  it.each(['hello', 'to eat (food)', 'a = b', 'e-mail', 'x@y', '你好'])('accepts %j', (value) => {
    expect(cellProblem(value)).toBeUndefined();
  });
});

describe('buildCsv', () => {
  it('writes a BOM, the header, quoted cells and CRLF line ends', () => {
    const csv = buildCsv([
      { hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'say "hi", hello', tags: ['greeting', 'hsk1'] },
      { hanzi: '朋友' },
    ]);
    expect(csv).toEqual({
      ok: true,
      value:
        '\uFEFFhanzi,pinyin,meaning,tags\r\n' +
        '"你好","nǐ hǎo","say ""hi"", hello","greeting|hsk1"\r\n' +
        '"朋友","","",""\r\n',
    });
  });

  it('refuses a cell that would run as a formula, even without prior validation', () => {
    expect(
      buildCsv([
        { hanzi: '你', meaning: 'ok' },
        { hanzi: '好', meaning: '=HYPERLINK("x")' },
      ]),
    ).toEqual({ ok: false, error: 'words[1].meaning cannot be written' });
    expect(buildCsv([{ hanzi: '=cmd' }])).toEqual({
      ok: false,
      error: 'words[0].hanzi cannot be written',
    });
  });

  it('imports back through the app importer and preview unchanged', () => {
    const words = [
      { hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; "hi"', tags: ['greeting'] },
      { hanzi: '谢谢', meaning: 'thank you, thanks' },
      { hanzi: '朋友', pinyin: 'peng2you5' },
    ];
    const csv = buildCsv(words);
    if (!csv.ok) throw new Error(csv.error);
    const text = decodeUtf8(new TextEncoder().encode(csv.value));
    if (!text.ok) throw new Error(text.error.kind);
    const parsed = csvImporter.parse(text.value);
    expect(parsed).toEqual({
      ok: true,
      value: [
        { line: 2, hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'hello; "hi"', tags: ['greeting'] },
        { line: 3, hanzi: '谢谢', meaning: 'thank you, thanks' },
        { line: 4, hanzi: '朋友', pinyin: 'peng2you5' },
      ],
    });
    const preview = buildPreview(parsed.ok ? parsed.value : [], {
      existing: [],
      deletedHanzi: new Set(),
      pinyin: pinyinProTool,
    });
    expect(preview.summary.byStatus).toMatchObject({ new: 3, error: 0 });
    expect(preview.rows[1]?.pinyinGenerated).toBe(true);
  });
});
