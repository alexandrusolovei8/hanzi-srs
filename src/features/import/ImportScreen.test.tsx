import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import ImportScreen from './ImportScreen.tsx';

function csvFile(content: BlobPart[], name = 'lesson-1.csv') {
  return new File(content, name, { type: 'text/csv' });
}

async function renderScreen(
  setupDeck?: (repos: ReturnType<typeof setupRepos>['repos']) => Promise<void>,
) {
  const ctx = setupRepos();
  await setupDeck?.(ctx.repos);
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<ImportScreen repos={ctx.repos} onClose={onClose} />);
  // Wait until decks are loaded (the select becomes enabled).
  await waitFor(() => {
    expect(screen.getByRole('combobox', { name: '2. Deck' })).toBeEnabled();
  });
  return { ...ctx, user, onClose };
}

async function choose(user: ReturnType<typeof userEvent.setup>, file: File | File[]) {
  await user.upload(screen.getByLabelText('1. CSV files'), file);
  await user.click(screen.getByRole('button', { name: 'Preview' }));
}

const rowFor = (hanzi: string) => {
  const cell = screen.getByRole('cell', { name: hanzi });
  const row = cell.closest('tr');
  if (!row) throw new Error(`no row for ${hanzi}`);
  return within(row);
};

describe('ImportScreen step 1', () => {
  it('offers a Safari/Files-friendly file picker and downloadable templates', async () => {
    await renderScreen();
    const input = screen.getByLabelText('1. CSV files');
    expect(input).toHaveAttribute('type', 'file');
    expect(input.getAttribute('accept')).toContain('.csv');
    expect(input.getAttribute('accept')).toContain('text/csv');
    const template = screen.getByRole('link', { name: 'Template (comma)' });
    expect(template).toHaveAttribute('download');
    expect(template.getAttribute('href')).toMatch(/templates\/hanzi-srs-template\.csv$/u);
  });

  it('defaults to a new deck named after the file when there are no decks', async () => {
    const { user } = await renderScreen();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
    await user.upload(screen.getByLabelText('1. CSV files'), csvFile(['hanzi\n你好']));
    expect(screen.getByLabelText('New deck name')).toHaveValue('lesson-1');
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
  });

  it('rejects a non-UTF-8 file with a clear message and imports nothing', async () => {
    const { user, db } = await renderScreen();
    await choose(user, csvFile(['hanzi\n', new Uint8Array([0xc4, 0xe3, 0xba, 0xc3])]));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('not UTF-8');
    expect(alert).toHaveTextContent('CSV UTF-8');
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    expect(await db.decks.count()).toBe(0);
  });

  it('explains a missing hanzi column', async () => {
    const { user } = await renderScreen();
    await choose(user, csvFile(['pinyin,meaning\nnǐ,you']));
    expect(await screen.findByRole('alert')).toHaveTextContent('no "hanzi" column');
  });
});

describe('ImportScreen step 2', () => {
  const sample = [
    '﻿hanzi;pinyin;meaning;tags',
    '你好;nǐ hǎo;hello;greeting|hsk1',
    '朋友;;friend;',
    '学习;xuéxi;to study;',
    'abc;;not chinese;',
    '你好;nǐ hǎo;again;',
  ].join('\r\n');

  it('shows every row with a text status, a summary, and imports into a new deck', async () => {
    const { user, repos } = await renderScreen();
    await choose(user, csvFile([sample]));

    expect(await screen.findByText('Step 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Summary: 5 rows' })).toBeInTheDocument();

    expect(rowFor('朋友').getByText('generated')).toBeInTheDocument();
    expect(rowFor('学习').getByText('Warning')).toBeInTheDocument();
    expect(rowFor('abc').getByText('Error')).toBeInTheDocument();
    expect(screen.getByText('Same hanzi as line 2; skipped.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Import 3 words' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Imported into lesson-1');
    expect(status).toHaveTextContent('Added: 3');

    const [deck] = await repos.decks.list();
    const words = await repos.words.listByDeck(deck?.id ?? '');
    expect(words.map((w) => [w.hanzi, w.pinyin])).toEqual([
      ['你好', 'nǐ hǎo'],
      ['朋友', 'péng yǒu'],
      ['学习', 'xuéxi'],
    ]);
  });

  it('uses the suggestion for one row on request', async () => {
    const { user } = await renderScreen();
    await choose(user, csvFile([sample]));
    await user.click(await screen.findByRole('button', { name: 'Use suggestion xué xí for 学习' }));

    const row = rowFor('学习');
    expect(row.getByText('xué xí')).toBeInTheDocument();
    expect(row.queryByText('Warning')).not.toBeInTheDocument();
    expect(row.queryByRole('button', { name: /Use suggestion/u })).not.toBeInTheDocument();
  });

  it('skips changed words unless "update the changed words" is ticked', async () => {
    let deckId = '';
    const { user, repos } = await renderScreen(async (r) => {
      deckId = unwrap(await r.decks.create('HSK 1')).id;
      unwrap(
        await r.imports.commit(
          { kind: 'existing', deckId },
          [
            {
              hanzi: '你好',
              pinyin: 'nǐ hǎo',
              meaning: 'hello',
              tags: [],
              provided: { pinyin: true, meaning: true, tags: true },
            },
          ],
          { updateChanged: false },
        ),
      );
    });
    expect(screen.getByRole('combobox', { name: '2. Deck' })).toHaveValue(deckId);

    await choose(user, csvFile(['hanzi,meaning\n你好,hi there']));
    expect(await rowFor('你好').findByText('Changed')).toBeInTheDocument();
    expect(screen.getByText('Already in this deck; differs in meaning.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 0 words' })).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /Update the changed words \(1\)/u }));
    await user.click(screen.getByRole('button', { name: 'Import 1 word' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Updated: 1');
    expect((await repos.words.listByDeck(deckId))[0]?.meaning).toBe('hi there');
  });

  it('importing the same file twice creates no duplicates', async () => {
    const { user, db } = await renderScreen(async (r) => {
      unwrap(await r.decks.create('HSK 1'));
    });
    const file = csvFile(['hanzi,pinyin\n你好,nǐ hǎo\n谢谢,xièxie']);
    await choose(user, file);
    await user.click(await screen.findByRole('button', { name: 'Import 2 words' }));
    await user.click(await screen.findByRole('button', { name: 'Import more files' }));

    await choose(user, file);
    expect(await screen.findByRole('heading', { name: 'Summary: 2 rows' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 0 words' })).toBeDisabled();
    expect(await db.words.count()).toBe(2);
  });

  it('goes back to step 1 and closes', async () => {
    const { user, onClose } = await renderScreen();
    await choose(user, csvFile(['hanzi\n你好']));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows an error and stays on the preview when the commit fails', async () => {
    const { user, repos } = await renderScreen();
    await choose(user, csvFile(['hanzi\n你好']));
    vi.spyOn(repos.imports, 'commitMany').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'not-found', id: 'x' },
    });
    await user.click(await screen.findByRole('button', { name: 'Import 1 word' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was imported');
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument();
  });
});

describe('ImportScreen with several files', () => {
  const lesson1 = csvFile(
    ['hanzi,pinyin,meaning\n你好,nǐ hǎo,hello\n谢谢,xiè xie,thanks'],
    'lesson-1.csv',
  );
  const lesson2 = csvFile(['hanzi,meaning\n你好,hi\n朋友,friend'], 'lesson-2.csv');
  const broken = csvFile(['pinyin\nni'], 'broken.csv');

  it('lets the picker select several files and lists them', async () => {
    const { user } = await renderScreen();
    expect(screen.getByLabelText('1. CSV files')).toHaveAttribute('multiple');
    await user.upload(screen.getByLabelText('1. CSV files'), [lesson1, lesson2]);
    expect(screen.getByText('2 files selected:')).toBeInTheDocument();
    expect(screen.getByLabelText('New deck name')).toHaveValue('lesson-1');
  });

  it('imports all files into one deck; a word repeated in another file counts once', async () => {
    const { user, repos } = await renderScreen();
    await choose(user, [lesson1, lesson2]);

    expect(await screen.findByRole('heading', { name: 'Summary: 4 rows' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'File' })).toBeInTheDocument();
    expect(screen.getByText('Same hanzi as lesson-1.csv, line 2; skipped.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Import 3 words' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Imported 2 files into lesson-1');
    expect(status).toHaveTextContent('Added: 3');

    const decks = await repos.decks.list();
    expect(decks.map((d) => d.name)).toEqual(['lesson-1']);
    const words = await repos.words.listByDeck(decks[0]?.id ?? '');
    expect(words.map((w) => w.hanzi)).toEqual(['你好', '谢谢', '朋友']);
  });

  it('reports a broken file by name and still imports the others', async () => {
    const { user, db } = await renderScreen();
    await choose(user, [broken, lesson1]);

    const failures = await screen.findByRole('region', { name: /Not imported: 1 file/u });
    expect(failures).toHaveTextContent('broken.csv: The header has no "hanzi" column');
    await user.click(screen.getByRole('button', { name: 'Import 2 words' }));
    // The deck name defaults to the first picked file; the user sees and can edit it in step 1.
    expect(await screen.findByRole('status')).toHaveTextContent('Imported into broken');
    expect(await db.words.count()).toBe(2);
  });

  it('stays on step 1 with every file named when no file can be read', async () => {
    const { user, db } = await renderScreen();
    const alsoBroken = csvFile(['hanzi\n'], 'empty.csv');
    await choose(user, [broken, alsoBroken]);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('broken.csv:');
    expect(alert).toHaveTextContent('empty.csv:');
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    expect(await db.decks.count()).toBe(0);
  });

  it('creates one deck per file, reusing a deck with the file name', async () => {
    let lesson2Id = '';
    const { user, repos } = await renderScreen(async (r) => {
      lesson2Id = unwrap(await r.decks.create('Lesson-2')).id;
    });
    await user.upload(screen.getByLabelText('1. CSV files'), [lesson1, lesson2]);
    await user.click(screen.getByRole('radio', { name: /One deck per file/u }));

    const plan = screen.getByRole('list', { name: 'Deck for each file' });
    expect(plan).toHaveTextContent('lesson-1.csv → lesson-1 (new deck)');
    expect(plan).toHaveTextContent('lesson-2.csv → Lesson-2 (existing deck)');
    expect(screen.queryByRole('combobox', { name: '2. Deck' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('2 files → 2 decks')).toBeInTheDocument();
    // Per deck: 你好 is new in both decks, not a duplicate across files.
    expect(screen.queryByText(/Same hanzi as/u)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Import 4 words' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Imported 2 files into 2 decks');
    expect(status).toHaveTextContent('Added: 4');
    expect(screen.getByRole('list', { name: 'Words added per deck' })).toHaveTextContent(
      'lesson-1: 2 added',
    );

    const decks = await repos.decks.list();
    expect(decks.map((d) => d.name)).toEqual(['lesson-1', 'Lesson-2']);
    expect((await repos.words.listByDeck(lesson2Id)).map((w) => w.hanzi)).toEqual(['你好', '朋友']);
  });

  it('uses a suggestion in one file without touching the same line of another file', async () => {
    const { user } = await renderScreen();
    const a = csvFile(['hanzi,pinyin\n学习,xuexi'], 'a.csv');
    const b = csvFile(['hanzi,pinyin\n学生,xuesheng'], 'b.csv');
    await choose(user, [a, b]);
    await user.click(await screen.findByRole('button', { name: 'Use suggestion xué xí for 学习' }));
    expect(rowFor('学习').getByText('xué xí')).toBeInTheDocument();
    expect(rowFor('学生').getByText('xuesheng')).toBeInTheDocument();
  });

  it('refuses more files than the limit before reading them', async () => {
    const { user } = await renderScreen();
    const many = Array.from({ length: 21 }, (_, i) => csvFile(['hanzi\n你'], `f${String(i)}.csv`));
    await choose(user, many);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You picked 21 files; the limit is 20',
    );
  });

  it('writes nothing when the commit of several decks fails', async () => {
    const { user, repos, db } = await renderScreen();
    await user.upload(screen.getByLabelText('1. CSV files'), [lesson1, lesson2]);
    await user.click(screen.getByRole('radio', { name: /One deck per file/u }));
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    vi.spyOn(repos.imports, 'commitMany').mockResolvedValueOnce({
      ok: false,
      error: { kind: 'not-found', id: 'x' },
    });
    await user.click(await screen.findByRole('button', { name: 'Import 4 words' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was imported');
    expect(await db.decks.count()).toBe(0);
  });
});

describe('ImportScreen — database failures', () => {
  it('says the decks could not be read, and reads them again on "Try again"', async () => {
    const { repos } = setupRepos();
    vi.spyOn(repos.decks, 'list').mockRejectedValueOnce(new Error('VersionError'));
    const user = userEvent.setup();
    render(<ImportScreen repos={repos} onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your decks could not be read from this device.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '2. Deck' })).toBeEnabled();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('is not stuck busy when reading for the preview throws', async () => {
    const { user, repos } = await renderScreen(async (r) => {
      unwrap(await r.decks.create('HSK 1'));
    });
    vi.spyOn(repos.imports, 'previewContext').mockRejectedValueOnce(new Error('UnknownError'));
    await choose(user, csvFile(['hanzi\n你好']));

    expect(await screen.findByRole('alert')).toHaveTextContent('The files could not be read.');
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
  });

  it('is not stuck busy when the import itself throws', async () => {
    const { user, repos, db } = await renderScreen();
    vi.spyOn(repos.imports, 'commitMany').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await choose(user, csvFile(['hanzi\n你好']));
    await user.click(await screen.findByRole('button', { name: 'Import 1 word' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was imported');
    expect(screen.getByRole('button', { name: 'Import 1 word' })).toBeEnabled();
    expect(await db.words.count()).toBe(0);
  });
});

describe('ImportScreen — demo deck', () => {
  it('imports the HSK1 demo deck without a file', async () => {
    const { user, db } = await renderScreen();
    await user.click(screen.getByRole('button', { name: 'Load HSK1 Demo Deck (20 words)' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Imported into HSK 1 demo');
    expect(screen.getByRole('status')).toHaveTextContent('Added: 20');
    expect(await db.words.count()).toBe(20);
  });
});
