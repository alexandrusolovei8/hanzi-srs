// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { err, ok, type Result } from '../../src/domain/result.ts';
import { pinyinProTool } from '../../src/importers/enrich/pinyinTool.ts';
import { syntheticBackup, word } from '../test-utils/backup.ts';
import { proposeWords, type ProposeDeps, type ProposeInput } from './propose.ts';

interface Written {
  readonly stem: string;
  readonly content: string;
}

function deps(overrides: Partial<ProposeDeps> = {}) {
  const written: Written[] = [];
  const value: ProposeDeps = {
    backup: syntheticBackup(),
    pinyin: pinyinProTool,
    write: (stem, content) => {
      written.push({ stem, content });
      return Promise.resolve(ok(`${stem}.csv`));
    },
    ...overrides,
  };
  return { deps: value, written };
}

async function run(input: ProposeInput, d = deps()) {
  return { result: await proposeWords(input, d.deps), written: d.written };
}

const rows = (content: string) =>
  content
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n');

describe('proposeWords', () => {
  it('writes the new words for a new deck and explains the next step', async () => {
    const { result, written } = await run({
      deckName: 'Travel',
      words: [{ hanzi: '火车', pinyin: 'huǒchē', meaning: 'train', tags: ['transport'] }],
    });
    expect(written).toEqual([
      {
        stem: 'Travel',
        content: '\uFEFFhanzi,pinyin,meaning,tags\r\n"火车","huǒchē","train","transport"\r\n',
      },
    ]);
    expect(result).toEqual({
      ok: true,
      value: {
        file: 'outbox/Travel.csv',
        nextStep: expect.stringContaining('new deck') as unknown,
        deck: { name: 'Travel', existing: false },
        duplicatesChecked: true,
        summary: { new: 1, restore: 0, duplicate: 0, changed: 0, error: 0 },
        rows: [{ hanzi: '火车', status: 'new', written: true }],
      },
    });
  });

  it('checks an existing deck matched by name: skips duplicates, keeps changes and restores', async () => {
    const { result, written } = await run({
      deckName: '  HSK 1 ',
      words: [
        { hanzi: '你好', pinyin: 'nǐ hǎo', meaning: 'hello' },
        { hanzi: '谢谢', meaning: 'thanks' },
        { hanzi: '再见', pinyin: 'zàijiàn' },
        { hanzi: '你好' },
      ],
    });
    expect(result.ok && result.value).toMatchObject({
      deck: { name: 'HSK 1', existing: true, id: 'd-hsk1' },
      summary: { new: 0, restore: 1, duplicate: 2, changed: 1, error: 0 },
      rows: [
        { hanzi: '你好', status: 'duplicate', written: false },
        { hanzi: '谢谢', status: 'changed', written: true, changedFields: ['meaning'] },
        { hanzi: '再见', status: 'restore', written: true },
        { hanzi: '你好', status: 'duplicate', written: false },
      ],
    });
    expect(rows(written[0]?.content ?? '')).toEqual([
      'hanzi,pinyin,meaning,tags',
      '"谢谢","","thanks",""',
      '"再见","zàijiàn","",""',
    ]);
  });

  it('uses deckId over the name, and rejects an unknown or deleted deck', async () => {
    const byId = await run({ deckName: 'Anything', deckId: 'd-food', words: [{ hanzi: '米饭' }] });
    expect(byId.result.ok && byId.result.value).toMatchObject({
      file: null,
      deck: { name: 'Anything', existing: true, id: 'd-food' },
      summary: { duplicate: 1 },
    });
    expect(byId.written).toEqual([]);

    for (const deckId of ['nope', 'd-old']) {
      const unknown = await run({ deckName: 'X', deckId, words: [{ hanzi: '米饭' }] });
      expect(unknown.result).toEqual({
        ok: false,
        error: expect.stringContaining('list_decks') as unknown,
      });
    }
  });

  it('works without a backup (first deck) and says duplicates were not checked', async () => {
    const d = deps({ backup: undefined });
    const { result } = await run({ deckName: 'HSK 1', words: [{ hanzi: '你好' }] }, d);
    expect(result.ok && result.value).toMatchObject({
      deck: { existing: false },
      duplicatesChecked: false,
      rows: [{ status: 'new', pinyinGenerated: true }],
    });
    const withId = await run({ deckName: 'A', deckId: 'd-hsk1', words: [{ hanzi: '你' }] }, d);
    expect(withId.result.ok).toBe(false);
  });

  it('reports pinyin warnings without changing the word', async () => {
    const { result, written } = await run({
      deckName: 'Food',
      words: [
        { hanzi: '面包', pinyin: 'mian bao' },
        { hanzi: '牛奶a', pinyin: 'niú nǎi' },
      ],
    });
    expect(result.ok && result.value).toMatchObject({
      rows: [
        { warnings: [{ kind: 'pinyin-no-tones', suggested: 'miàn bāo' }] },
        { warnings: [{ kind: 'non-han', chars: ['a'] }] },
      ],
    });
    expect(written[0]?.content).toContain('"mian bao"');
  });

  it.each(['CON', '../outbox', 'a/b', 'deck.csv', ''])(
    'rejects the deck name %j without writing',
    async (deckName) => {
      const { result, written } = await run({ deckName, words: [{ hanzi: '你' }] });
      expect(result).toEqual({
        ok: false,
        error: expect.stringMatching(/^deckName: /) as unknown,
      });
      expect(written).toEqual([]);
    },
  );

  it.each([
    ['=HYPERLINK("http://x")', 'formula'],
    ['+1 555', 'formula'],
    ['-ish', 'formula'],
    ['@cmd', 'formula'],
    ['\t=1', 'formula'],
    ['\r=1', 'formula'],
    [' =1', 'formula'],
    ['line\nbreak', 'invisible'],
  ])('rejects the meaning %j (%s) without writing', async (meaning, kind) => {
    const { result, written } = await run({
      deckName: 'Deck',
      words: [
        { hanzi: '你', meaning: 'fine' },
        { hanzi: '好', meaning },
      ],
    });
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining(
        kind === 'formula' ? 'words[1].meaning starts with' : 'words[1].meaning contains',
      ) as unknown,
    });
    expect(written).toEqual([]);
  });

  it('checks tags too and lists at most ten problems', async () => {
    const words = Array.from({ length: 12 }, () => ({ hanzi: '你', tags: ['ok', '=bad'] }));
    const { result } = await run({ deckName: 'Deck', words });
    expect(!result.ok && result.error.split('\n')).toHaveLength(10);
    expect(!result.ok && result.error).toContain('words[0].tags[1] starts with');
  });

  it('passes a write error through', async () => {
    const d = deps({
      write: (): Promise<Result<string, string>> => Promise.resolve(err('The outbox is full.')),
    });
    const { result } = await run({ deckName: 'New', words: [{ hanzi: '茶' }] }, d);
    expect(result).toEqual({ ok: false, error: 'The outbox is full.' });
  });

  it('still refuses an invisible character in hanzi if the schema was bypassed', async () => {
    const softHyphen = String.fromCharCode(0xad);
    const backup = syntheticBackup({ words: [word('w', 'd-hsk1', '水')] });
    const { result, written } = await run(
      { deckName: 'Tea', words: [{ hanzi: `茶${softHyphen}` }] },
      deps({ backup }),
    );
    expect(result).toEqual({ ok: false, error: 'words[0].hanzi cannot be written' });
    expect(written).toEqual([]);
  });
});
