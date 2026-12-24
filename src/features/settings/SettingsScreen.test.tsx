import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Repositories } from '../../db/repositories/index.ts';
import { setupRepos, unwrap } from '../../db/test-utils/setup.ts';
import { err, ok } from '../../domain/result.ts';
import { DEFAULT_SETTINGS, type SettingsInput, type StudySettings } from '../../domain/settings.ts';
import SettingsScreen from './SettingsScreen.tsx';

// SPEC §5 "Settings": the four fields, by the names of the settings table.
const retention = () => screen.findByLabelText(/Desired retention/u);
const newPerDay = () => screen.findByLabelText(/New cards per day/u);
const maxReviews = () => screen.findByLabelText(/Maximum reviews per day/u);
const cutoff = () => screen.findByLabelText(/Day cutoff hour/u);

const NOTE = 'Saved on this device only — not in backups. Use the same values on every device.';
const message = (min: number, max: number) =>
  new RegExp(`^Must be a whole number from ${String(min)} to ${String(max)}\\.?$`, 'u');
const anyMessage = /^Must be a whole number from/u;

function renderSettings(ctx: ReturnType<typeof setupRepos>) {
  const onClose = vi.fn();
  const onOpenLicenses = vi.fn();
  render(
    <SettingsScreen
      settings={ctx.repos.settings}
      onClose={onClose}
      onOpenLicenses={onOpenLicenses}
    />,
  );
  return { onClose, onOpenLicenses, user: userEvent.setup() };
}

async function replace(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.clear(field);
  if (text !== '') await user.type(field, text);
}

describe('SettingsScreen — form (SPEC §5 "Settings")', () => {
  it('shows the four settings with their defaults when nothing is stored', async () => {
    // SPEC §5 Settings: defaults 90 % · 20 · 200 · 4; retention typed as an integer percent.
    renderSettings(setupRepos());
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(await retention()).toHaveDisplayValue('90');
    expect(await newPerDay()).toHaveDisplayValue('20');
    expect(await maxReviews()).toHaveDisplayValue('200');
    expect(await cutoff()).toHaveDisplayValue('4');
  });

  it('shows the stored values, desired retention as a percent', async () => {
    const ctx = setupRepos();
    unwrap(
      await ctx.repos.settings.save({
        desiredRetention: 85,
        newPerDay: 7,
        maxReviewsPerDay: 50,
        cutoffHour: 0,
      }),
    );
    renderSettings(ctx);
    expect(await retention()).toHaveDisplayValue('85');
    expect(await newPerDay()).toHaveDisplayValue('7');
    expect(await maxReviews()).toHaveDisplayValue('50');
    expect(await cutoff()).toHaveDisplayValue('0');
  });

  it('says the settings are device-local and not in backups', async () => {
    // SPEC §5 Settings: shown on the screen as "Saved on this device only — not in backups. …".
    renderSettings(setupRepos());
    expect(await screen.findByText(NOTE)).toBeInTheDocument();
  });

  it('shows one message per invalid field and saves nothing', async () => {
    // SPEC §5 Settings: "the form shows one message per invalid field ('Must be a whole number
    // from 70 to 99') and saves nothing until all are valid. Every field is required".
    const ctx = setupRepos();
    const { user } = renderSettings(ctx);
    await replace(user, await retention(), '100');
    await replace(user, await newPerDay(), '2.5');
    await replace(user, await maxReviews(), ''); // empty: required
    await replace(user, await cutoff(), '24');
    await user.keyboard('{Enter}');

    expect(await screen.findByText(message(70, 99))).toBeInTheDocument();
    expect(screen.getByText(message(0, 200))).toBeInTheDocument();
    expect(screen.getByText(message(0, 9999))).toBeInTheDocument();
    expect(screen.getByText(message(0, 23))).toBeInTheDocument();
    expect(screen.getAllByText(anyMessage)).toHaveLength(4);
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('a single invalid field shows a single message, and the valid fields are not saved', async () => {
    // SPEC §5 Settings: one message per invalid field; nothing saved until all are valid.
    const ctx = setupRepos();
    const { user } = renderSettings(ctx);
    await replace(user, await newPerDay(), '30');
    await replace(user, await retention(), '69');
    await user.keyboard('{Enter}');

    expect(await screen.findByText(message(70, 99))).toBeInTheDocument();
    expect(screen.getAllByText(anyMessage)).toHaveLength(1);
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('saves valid values (retention as a fraction) and goes back', async () => {
    // SPEC §5 Settings: integer percent 70–99 stored as 0.70–0.99; Back leaves Settings.
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await retention(), '80');
    await replace(user, await newPerDay(), '5');
    await replace(user, await maxReviews(), '0');
    await replace(user, await cutoff(), '23');
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: /^‹/u }));

    await waitFor(async () => {
      const saved = await ctx.repos.settings.get();
      expect(saved.desiredRetention).toBeCloseTo(0.8, 10);
      expect(saved).toMatchObject({ newPerDay: 5, maxReviewsPerDay: 0, cutoffHour: 23 });
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText(anyMessage)).not.toBeInTheDocument();
  });

  it('Back returns home', async () => {
    // SPEC §5 Settings: leaving Settings goes back (home reloads).
    const { user, onClose } = renderSettings(setupRepos());
    await user.click(await screen.findByRole('button', { name: /^‹/u }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
  });
});

// --- SPEC §5 "Settings" → "Form" rules ---

const CUSTOM_INPUT: SettingsInput = {
  desiredRetention: 85,
  newPerDay: 7,
  maxReviewsPerDay: 50,
  cutoffHour: 6,
};
const CUTOFF_NOTE =
  "Changing this changes what counts as today: today's counts and limits restart at the new hour.";
const SAVE_FAILED = 'Settings could not be saved on this device. Try again.';
const backButton = () => screen.getByRole('button', { name: /^‹/u });
const saveButton = () => screen.getByRole('button', { name: 'Save' });

/** True when `later` comes after `earlier` in document order. */
function isAfter(earlier: Node, later: Node): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The element sits under `field` (after it in document order) and before `next`, if given. */
function expectUnder(element: HTMLElement, field: HTMLElement, next?: HTMLElement) {
  expect(isAfter(field, element)).toBe(true);
  if (next) expect(isAfter(element, next)).toBe(true);
}

async function storeCustom(ctx: ReturnType<typeof setupRepos>) {
  unwrap(await ctx.repos.settings.save(CUSTOM_INPUT));
}

function expectStoredCustom(stored: Awaited<ReturnType<Repositories['settings']['get']>>) {
  expect(stored.desiredRetention).toBeCloseTo(0.85, 10);
  expect(stored).toMatchObject({ newPerDay: 7, maxReviewsPerDay: 50, cutoffHour: 6 });
}

describe('SettingsScreen — form layout (SPEC §5 "Settings" → Form)', () => {
  it('shows four labelled number inputs in the order of the table, prefilled', async () => {
    // SPEC §5 Settings → Form: "Four labelled number inputs in the order of the table,
    // prefilled with the stored values (desired retention as a percent)".
    const ctx = setupRepos();
    await storeCustom(ctx);
    renderSettings(ctx);
    const fields = [await retention(), await newPerDay(), await maxReviews(), await cutoff()];
    for (const field of fields) expect(field).toHaveAttribute('type', 'number');
    expect(screen.getAllByRole('spinbutton')).toEqual(fields);
    expect(fields.map((f) => (f as HTMLInputElement).value)).toEqual(['85', '7', '50', '6']);
  });

  it('shows "0 = no new cards" under New cards per day and "0 = no reviews" under Maximum reviews per day', async () => {
    // SPEC §5 Settings → Form: "Help text under two fields".
    renderSettings(setupRepos());
    const newField = await newPerDay();
    const maxField = await maxReviews();
    expectUnder(screen.getByText('0 = no new cards'), newField, maxField);
    expectUnder(screen.getByText('0 = no reviews'), maxField, await cutoff());
  });

  it('shows the cutoff note under Day cutoff hour', async () => {
    // SPEC §5 Settings → Form: "Note under Day cutoff hour: 'Changing this changes what counts as
    // today: …'".
    renderSettings(setupRepos());
    const cutoffField = await cutoff();
    expectUnder(screen.getByText(CUTOFF_NOTE), cutoffField);
  });

  it('Save is a button below the four fields', async () => {
    // SPEC §5 Settings → Form: "Save is the primary button at the bottom".
    renderSettings(setupRepos());
    const fields = [await retention(), await newPerDay(), await maxReviews(), await cutoff()];
    const save = saveButton();
    for (const field of fields) expect(isAfter(field, save)).toBe(true);
  });
});

describe('SettingsScreen — saving (SPEC §5 "Settings" → Form)', () => {
  it('a valid save with the Save button stores the values and returns home', async () => {
    // SPEC §5 Settings → Form: "A valid save returns to home".
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await retention(), '85');
    await replace(user, await newPerDay(), '7');
    await replace(user, await maxReviews(), '50');
    await replace(user, await cutoff(), '6');
    await user.click(saveButton());

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expectStoredCustom(await ctx.repos.settings.get());
  });

  it('Enter in any field submits the form', async () => {
    // SPEC §5 Settings → Form: "Enter in any field submits too".
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await cutoff(), '6');
    await replace(user, await maxReviews(), '50');
    await replace(user, await newPerDay(), '7');
    await replace(user, await retention(), '85');
    await user.keyboard('{Enter}'); // focus is in the first field
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expectStoredCustom(await ctx.repos.settings.get());
  });
});

describe('SettingsScreen — invalid fields (SPEC §5 "Settings" → Form)', () => {
  it('marks invalid fields with aria-invalid and aria-describedby pointing at their message under the field', async () => {
    // SPEC §5 Settings → Form: "An invalid field gets aria-invalid='true' and aria-describedby
    // pointing at its message, which sits under the field".
    const ctx = setupRepos();
    const { user } = renderSettings(ctx);
    await replace(user, await newPerDay(), '201');
    await replace(user, await cutoff(), '');
    await user.click(saveButton());

    const newField = await newPerDay();
    const cutoffField = await cutoff();
    await waitFor(() => {
      expect(newField).toHaveAttribute('aria-invalid', 'true');
    });
    expect(cutoffField).toHaveAttribute('aria-invalid', 'true');
    expect(await retention()).not.toHaveAttribute('aria-invalid', 'true');
    expect(await maxReviews()).not.toHaveAttribute('aria-invalid', 'true');

    for (const [field, text, next] of [
      [newField, message(0, 200), await maxReviews()],
      [cutoffField, message(0, 23), undefined],
    ] as const) {
      const ids = (field.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean);
      const described = ids
        .map((id) => document.getElementById(id))
        .filter((el): el is HTMLElement => el !== null);
      const messageEl = described.find((el) => text.test(el.textContent.trim()));
      expect(messageEl, `message for ${field.id}`).toBeDefined();
      if (messageEl) expectUnder(messageEl, field, next);
    }
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('moves the focus to the first invalid field and saves nothing', async () => {
    // SPEC §5 Settings → Form: "the focus moves to the first invalid field. Nothing is saved."
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '-1');
    await replace(user, await cutoff(), '24');
    await user.click(saveButton());

    const first = await newPerDay();
    await waitFor(() => {
      expect(first).toHaveFocus();
    });
    expect(onClose).not.toHaveBeenCalled();
    expectStoredCustom(await ctx.repos.settings.get());
  });
});

describe('SettingsScreen — save failure (SPEC §5 "Settings" → Form)', () => {
  it('stays open with the values as typed and says the settings could not be saved', async () => {
    // SPEC §5 Settings → Form: "If saving fails (storage error), the screen stays open with the
    // values as typed and says 'Settings could not be saved on this device. Try again.'"
    const save = vi.fn<Repositories['settings']['save']>(() =>
      Promise.resolve(err({ kind: 'write-failed' as const, message: 'QuotaExceededError' })),
    );
    const failing: Repositories['settings'] = {
      get: () => Promise.resolve(DEFAULT_SETTINGS),
      save,
    };
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsScreen settings={failing} onClose={onClose} onOpenLicenses={vi.fn()} />);

    await replace(user, await retention(), '85');
    await replace(user, await newPerDay(), '7');
    await replace(user, await maxReviews(), '50');
    await replace(user, await cutoff(), '6');
    await user.click(saveButton());

    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();
    expect(save).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(await retention()).toHaveDisplayValue('85');
    expect(await newPerDay()).toHaveDisplayValue('7');
    expect(await maxReviews()).toHaveDisplayValue('50');
    expect(await cutoff()).toHaveDisplayValue('6');
  });
});

describe('SettingsScreen — Reset to defaults (SPEC §5 "Settings" → Form)', () => {
  it('fills the form with the defaults without saving', async () => {
    // SPEC §5 Settings → Form: "Reset to defaults (secondary button) fills the form with the
    // defaults without saving".
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    expect(await retention()).toHaveDisplayValue('85');
    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));

    expect(await retention()).toHaveDisplayValue('90');
    expect(await newPerDay()).toHaveDisplayValue('20');
    expect(await maxReviews()).toHaveDisplayValue('200');
    expect(await cutoff()).toHaveDisplayValue('4');
    expectStoredCustom(await ctx.repos.settings.get());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Save after Reset to defaults stores the defaults', async () => {
    // SPEC §5 Settings → Form: "Save stores them".
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    expect(await retention()).toHaveDisplayValue('85');
    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    const stored = await ctx.repos.settings.get();
    expect(stored.desiredRetention).toBeCloseTo(0.9, 10);
    expect(stored).toMatchObject({
      newPerDay: DEFAULT_SETTINGS.newPerDay,
      maxReviewsPerDay: DEFAULT_SETTINGS.maxReviewsPerDay,
      cutoffHour: DEFAULT_SETTINGS.cutoffHour,
    });
  });
});

describe('SettingsScreen — Back with unsaved changes (SPEC §5 "Settings" → Form)', () => {
  const DIALOG = 'Discard changes?';

  function expectInAppDialog() {
    const title = screen.getByText(DIALOG);
    expect(title.closest('[role="dialog"], [role="alertdialog"], dialog')).not.toBeNull();
  }

  it('asks "Discard changes?" in an in-app dialog; Discard goes home and saves nothing', async () => {
    // SPEC §5 Settings → Form: "Back with unsaved changes … asks 'Discard changes?' in an in-app
    // dialog with 'Discard' (back to home, nothing saved)".
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '30');
    await user.click(backButton());

    expect(await screen.findByText(DIALOG)).toBeInTheDocument();
    expectInAppDialog();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('"Keep editing" stays on the screen with the values kept', async () => {
    // SPEC §5 Settings → Form: "'Keep editing' (stay, values kept)".
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '30');
    await replace(user, await cutoff(), '6');
    await user.click(backButton());
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));

    await waitFor(() => {
      expect(screen.queryByText(DIALOG)).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(await newPerDay()).toHaveDisplayValue('30');
    expect(await cutoff()).toHaveDisplayValue('6');
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('after "Reset to defaults" (values differ from the stored ones) Back asks too', async () => {
    // SPEC §5 Settings → Form: unsaved changes include "after 'Reset to defaults'".
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    expect(await retention()).toHaveDisplayValue('85');
    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    await user.click(backButton());

    expect(await screen.findByText(DIALOG)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expectStoredCustom(await ctx.repos.settings.get());
  });

  it('Back without changes goes home at once, with no dialog', async () => {
    // SPEC §5 Settings → Form: "Without unsaved changes, Back goes home at once."
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    expect(await retention()).toHaveDisplayValue('85');
    await user.click(backButton());
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText(DIALOG)).not.toBeInTheDocument();
  });

  it('the dialog is an alertdialog named by its "Discard changes?" text, with focus on "Keep editing"', async () => {
    // SPEC §5 Settings → Form: "The dialog has role='alertdialog', is labelled by its 'Discard
    // changes?' text and gets the focus on 'Keep editing' when it opens".
    const { user } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '30');
    await user.click(backButton());

    const dialog = await screen.findByRole('alertdialog', { name: DIALOG });
    expect(dialog).toBeInTheDocument();
    const keep = screen.getByRole('button', { name: 'Keep editing' });
    expect(dialog).toContainElement(keep);
    await waitFor(() => {
      expect(keep).toHaveFocus();
    });
  });

  it('Escape works as "Keep editing": dialog closes, values kept, onClose not called', async () => {
    // SPEC §5 Settings → Form: "Escape works as 'Keep editing'" ("stay, values kept").
    const ctx = setupRepos();
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '30');
    await replace(user, await cutoff(), '6');
    await user.click(backButton());
    await screen.findByRole('alertdialog', { name: DIALOG });
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(screen.queryByText(DIALOG)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(await newPerDay()).toHaveDisplayValue('30');
    expect(await cutoff()).toHaveDisplayValue('6');
    expect(await ctx.db.meta.get('settings')).toBeUndefined();
  });

  it('after "Keep editing" the focus goes back to the Back button', async () => {
    // SPEC §5 Settings → Form: "When it closes without leaving the screen, the focus goes back to
    // the Back button".
    const { user } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '30');
    await user.click(backButton());
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(backButton()).toHaveFocus();
    });
  });

  it('after Escape the focus goes back to the Back button', async () => {
    // SPEC §5 Settings → Form: "Escape works as 'Keep editing'. When it closes without leaving
    // the screen, the focus goes back to the Back button".
    const { user } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '30');
    await user.click(backButton());
    await screen.findByRole('alertdialog', { name: DIALOG });
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(backButton()).toHaveFocus();
    });
  });

  it('a field edited back to its stored value is not an unsaved change', async () => {
    // SPEC §5 Settings → Form: unsaved changes = "any field differs from the stored values".
    const ctx = setupRepos();
    await storeCustom(ctx);
    const { user, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '30');
    await replace(user, await newPerDay(), '7');
    await user.click(backButton());
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(screen.queryByText(DIALOG)).not.toBeInTheDocument();
  });
});

// --- SPEC §5 "Settings" → Form refinements: help text links, save retry, only Save submits ---

/** Trimmed text of each element referenced by the field's aria-describedby. */
function describedTexts(field: HTMLElement): string[] {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(/\s+/u)
    .filter(Boolean)
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => el !== null)
    .map((el) => el.textContent.trim());
}

const CUSTOM_SETTINGS: StudySettings = {
  desiredRetention: 0.85,
  newPerDay: 7,
  maxReviewsPerDay: 50,
  cutoffHour: 6,
};

describe('SettingsScreen — aria-describedby lists help text and error (SPEC §5 "Settings" → Form)', () => {
  it('each field with help text or a note references it', async () => {
    // SPEC §5 Settings → Form: "Each input's aria-describedby lists its help text or note (when
    // it has one)".
    renderSettings(setupRepos());
    expect(describedTexts(await newPerDay())).toContain('0 = no new cards');
    expect(describedTexts(await maxReviews())).toContain('0 = no reviews');
    expect(describedTexts(await cutoff())).toContain(CUTOFF_NOTE);
  });

  it('a field only references its own help text, not the other fields’ ones', async () => {
    // SPEC §5 Settings → Form: "its help text or note".
    renderSettings(setupRepos());
    expect(describedTexts(await newPerDay())).not.toContain('0 = no reviews');
    expect(describedTexts(await maxReviews())).not.toContain('0 = no new cards');
    expect(describedTexts(await cutoff())).not.toContain('0 = no reviews');
  });

  it('when invalid, a field references both its help text or note and its error message', async () => {
    // SPEC §5 Settings → Form: "lists its help text or note (when it has one) and, when invalid,
    // its error message".
    const { user } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '201');
    await replace(user, await maxReviews(), '-1');
    await replace(user, await cutoff(), '24');
    await user.click(saveButton());

    const newField = await newPerDay();
    await waitFor(() => {
      expect(newField).toHaveAttribute('aria-invalid', 'true');
    });
    for (const [field, help, text] of [
      [newField, '0 = no new cards', message(0, 200)],
      [await maxReviews(), '0 = no reviews', message(0, 9999)],
      [await cutoff(), CUTOFF_NOTE, message(0, 23)],
    ] as const) {
      const texts = describedTexts(field);
      expect(texts, `help for ${field.id}`).toContain(help);
      expect(
        texts.some((t) => text.test(t)),
        `error for ${field.id}`,
      ).toBe(true);
    }
  });
});

describe('SettingsScreen — save error cleared on retry (SPEC §5 "Settings" → Form)', () => {
  const failure = () =>
    Promise.resolve(err({ kind: 'write-failed' as const, message: 'QuotaExceededError' }));

  it('pressing Save again clears the message (second save still pending)', async () => {
    // SPEC §5 Settings → Form: "The message is cleared when Save is pressed again."
    const save = vi
      .fn<Repositories['settings']['save']>()
      .mockImplementationOnce(failure)
      .mockImplementation(() => new Promise(() => undefined));
    const settings: Repositories['settings'] = {
      get: () => Promise.resolve(CUSTOM_SETTINGS),
      save,
    };
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsScreen settings={settings} onClose={onClose} onOpenLicenses={vi.fn()} />);

    expect(await retention()).toHaveDisplayValue('85');
    await replace(user, await newPerDay(), '8');
    await user.click(saveButton());
    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();

    await user.click(saveButton());
    await waitFor(() => {
      expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument();
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('pressing Save again clears the message (second save succeeds)', async () => {
    // SPEC §5 Settings → Form: "The message is cleared when Save is pressed again."
    const save = vi
      .fn<Repositories['settings']['save']>()
      .mockImplementationOnce(failure)
      .mockImplementation(() => Promise.resolve(ok({ ...CUSTOM_SETTINGS, newPerDay: 8 })));
    const settings: Repositories['settings'] = {
      get: () => Promise.resolve(CUSTOM_SETTINGS),
      save,
    };
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsScreen settings={settings} onClose={onClose} onOpenLicenses={vi.fn()} />);

    expect(await retention()).toHaveDisplayValue('85');
    await replace(user, await newPerDay(), '8');
    await user.click(saveButton());
    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument();

    await user.click(saveButton());
    await waitFor(() => {
      expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument();
    });
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsScreen — only Save submits (SPEC §5 "Settings" → Form)', () => {
  function spySettings() {
    const save = vi.fn<Repositories['settings']['save']>(() =>
      Promise.resolve(ok(CUSTOM_SETTINGS)),
    );
    const settings: Repositories['settings'] = {
      get: () => Promise.resolve(CUSTOM_SETTINGS),
      save,
    };
    return { save, settings };
  }

  it('"Reset to defaults" has type="button"', async () => {
    // SPEC §5 Settings → Form: "'Reset to defaults' and the dialog's buttons are type='button'".
    renderSettings(setupRepos());
    expect(await screen.findByRole('button', { name: 'Reset to defaults' })).toHaveAttribute(
      'type',
      'button',
    );
  });

  it('the dialog\'s "Discard" and "Keep editing" have type="button"', async () => {
    // SPEC §5 Settings → Form: "'Reset to defaults' and the dialog's buttons are type='button'".
    const { user } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '30');
    await user.click(backButton());
    expect(await screen.findByRole('button', { name: 'Keep editing' })).toHaveAttribute(
      'type',
      'button',
    );
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveAttribute('type', 'button');
  });

  it('clicking "Reset to defaults" does not call save and does not call onClose', async () => {
    // SPEC §5 Settings → Form: "Only Save submits the form"; Reset fills "without saving".
    const { save, settings } = spySettings();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsScreen settings={settings} onClose={onClose} onOpenLicenses={vi.fn()} />);
    expect(await retention()).toHaveDisplayValue('85');

    await user.click(screen.getByRole('button', { name: 'Reset to defaults' }));
    expect(await retention()).toHaveDisplayValue('90');
    expect(save).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clicking the dialog's buttons does not call save", async () => {
    // SPEC §5 Settings → Form: "Only Save submits the form".
    const { save, settings } = spySettings();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SettingsScreen settings={settings} onClose={onClose} onOpenLicenses={vi.fn()} />);
    expect(await retention()).toHaveDisplayValue('85');

    await replace(user, await newPerDay(), '30');
    await user.click(backButton());
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(save).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(backButton());
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(save).not.toHaveBeenCalled();
  });
});

describe('SettingsScreen — open-source licences', () => {
  it('opens the licences screen', async () => {
    const { user, onOpenLicenses, onClose } = renderSettings(setupRepos());
    await retention();
    await user.click(screen.getByRole('button', { name: 'Open-source licences' }));
    expect(onOpenLicenses).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before leaving unsaved changes, and goes to the licences on Discard', async () => {
    const ctx = setupRepos();
    const { user, onOpenLicenses, onClose } = renderSettings(ctx);
    await replace(user, await newPerDay(), '5');
    await user.click(screen.getByRole('button', { name: 'Open-source licences' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Discard changes?' }),
    ).toBeInTheDocument();
    expect(onOpenLicenses).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onOpenLicenses).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect((await ctx.repos.settings.get()).newPerDay).toBe(DEFAULT_SETTINGS.newPerDay);
  });

  it('"Keep editing" stays and gives the focus back to the licences button', async () => {
    const { user, onOpenLicenses } = renderSettings(setupRepos());
    await replace(user, await newPerDay(), '5');
    const link = screen.getByRole('button', { name: 'Open-source licences' });
    await user.click(link);
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onOpenLicenses).not.toHaveBeenCalled();
    expect(link).toHaveFocus();
    expect(await newPerDay()).toHaveDisplayValue('5');
  });
});

describe('SettingsScreen — appearance', () => {
  it('applies a theme at once, without touching the form', async () => {
    const set = vi.fn();
    const onClose = vi.fn();
    render(
      <SettingsScreen
        settings={setupRepos().repos.settings}
        onClose={onClose}
        onOpenLicenses={vi.fn()}
        theme={{ read: () => 'system', set }}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();

    await user.click(screen.getByRole('radio', { name: 'Dark' }));

    expect(set).toHaveBeenCalledWith('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    // Not an unsaved change: Back leaves without asking.
    await retention();
    await user.click(screen.getByRole('button', { name: /Home/u }));
    expect(onClose).toHaveBeenCalled();
  });
});
