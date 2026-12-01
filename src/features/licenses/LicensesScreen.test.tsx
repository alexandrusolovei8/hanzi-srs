import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import LicensesScreen from './LicensesScreen.tsx';

/** A stand-in for the generated THIRD_PARTY_LICENSES.txt. */
const FILE = [
  'Hanzi SRS includes code from the following open-source packages.',
  '='.repeat(80),
  'dexie 4.4.7',
  'License: Apache-2.0',
  '-'.repeat(80),
  'Apache License',
  '',
  'NOTICE:',
  'Dexie.js',
  'Copyright (c) 2014-2017 David Fahlander',
].join('\n');

describe('LicensesScreen', () => {
  it('shows the licences file with the title and a way back to Settings', async () => {
    const onBack = vi.fn();
    const loadText = vi.fn(() => Promise.resolve(FILE));
    render(<LicensesScreen onBack={onBack} loadText={loadText} />);

    expect(screen.getByRole('heading', { name: 'Open-source licences' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    const texts = await screen.findByLabelText('Licence texts');
    expect(texts).toHaveTextContent('dexie 4.4.7');
    expect(texts).toHaveTextContent('Copyright (c) 2014-2017 David Fahlander');
    expect(texts.textContent).toBe(FILE); // shown verbatim

    await userEvent.setup().click(screen.getByRole('button', { name: '‹ Settings' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('says when the file cannot be loaded and tries again', async () => {
    const loadText = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('HTTP 404'))
      .mockResolvedValueOnce(FILE);
    render(<LicensesScreen onBack={vi.fn()} loadText={loadText} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The licences could not be loaded. Try again.',
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Licence texts')).toHaveTextContent('dexie 4.4.7');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(loadText).toHaveBeenCalledTimes(2);
  });
});
