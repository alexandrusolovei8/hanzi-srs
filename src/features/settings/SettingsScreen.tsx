// Settings screen (SPEC §5 "Settings" → Form): four device-local study settings, validated in the
// domain, saved with Save (or Enter). Back with unsaved changes asks "Discard changes?".
import { useEffect, useId, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import type { CommitSummary, Repositories } from '../../db/repositories/index.ts';
import {
  DEFAULT_SETTINGS,
  settingsToInput,
  validateSettings,
  type SettingsField,
  type SettingsFieldError,
  type SettingsInput,
  type StudySettings,
} from '../../domain/settings.ts';
import { themeControl, type ThemeControl, type ThemePreference } from '../../platform/theme.ts';
import { DemoDeckButton } from '../demo/DemoDeckButton.tsx';
import type { DemoRepos } from '../demo/loadDemoDeck.ts';
import { BIG_BUTTON } from '../../ui/grades.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';

export interface SettingsScreenProps {
  readonly settings: Repositories['settings'];
  /** Back to home; home reloads its counts, so new settings apply at once. */
  readonly onClose: () => void;
  /** Opens the open-source licences screen (asks first if there are unsaved changes). */
  readonly onOpenLicenses: () => void;
  /** Repositories for "Load HSK1 Demo Deck"; without them the section is not shown. */
  readonly demo?: DemoRepos | undefined;
  /** Opens "Words & decks" (asks first if there are unsaved changes). */
  readonly onOpenWords?: (() => void) | undefined;
  /** The light/dark choice; applied at once, not part of the form. Injectable for tests. */
  readonly theme?: ThemeControl;
}

/** The form's values as typed (strings, so an empty or partial input is kept as is). */
type FormValues = { readonly [F in SettingsField]: string };

interface FieldSpec {
  readonly field: SettingsField;
  readonly label: string;
  /** Help text or note shown under the input and linked with aria-describedby. */
  readonly help?: string;
}

const FIELDS: readonly FieldSpec[] = [
  { field: 'desiredRetention', label: 'Desired retention (%)' },
  { field: 'newPerDay', label: 'New cards per day', help: '0 = no new cards' },
  { field: 'maxReviewsPerDay', label: 'Maximum reviews per day', help: '0 = no reviews' },
  {
    field: 'cutoffHour',
    label: 'Day cutoff hour',
    help: "Changing this changes what counts as today: today's counts and limits restart at the new hour.",
  },
];

const THEMES: readonly { readonly value: ThemePreference; readonly label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const DEVICE_LOCAL =
  'Saved on this device only — not in backups. Use the same values on every device.';
const SAVE_FAILED = 'Settings could not be saved on this device. Try again.';
const LOAD_FAILED = 'Your settings could not be read from this device. Showing the defaults.';

function toValues(settings: StudySettings): FormValues {
  const input = settingsToInput(settings);
  return {
    desiredRetention: String(input.desiredRetention),
    newPerDay: String(input.newPerDay),
    maxReviewsPerDay: String(input.maxReviewsPerDay),
    cutoffHour: String(input.cutoffHour),
  };
}

/** Empty → undefined (required, so invalid); anything else → its number (NaN if not one). */
function toInput(values: FormValues): SettingsInput {
  const parse = (text: string) => (text.trim() === '' ? undefined : Number(text));
  return {
    desiredRetention: parse(values.desiredRetention),
    newPerDay: parse(values.newPerDay),
    maxReviewsPerDay: parse(values.maxReviewsPerDay),
    cutoffHour: parse(values.cutoffHour),
  };
}

const sameValues = (a: FormValues, b: FormValues) =>
  FIELDS.every(({ field }) => a[field] === b[field]);

/** What loading the demo deck did, in words. */
function demoText({ added, restored }: CommitSummary): string {
  const n = added + restored;
  return n === 0
    ? 'The demo deck is already on this device.'
    : `Added ${String(n)} words. Go home to start reviewing.`;
}

const errorText = ({ min, max }: SettingsFieldError) =>
  `Must be a whole number from ${String(min)} to ${String(max)}.`;

export default function SettingsScreen({
  settings,
  onClose,
  onOpenLicenses,
  demo,
  onOpenWords,
  theme = themeControl,
}: SettingsScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const dialogTitleId = `${id}-discard`;
  /** The stored values, to tell unsaved changes; undefined while loading. */
  const [stored, setStored] = useState<FormValues>();
  const [values, setValues] = useState<FormValues>();
  const [errors, setErrors] = useState<readonly SettingsFieldError[]>([]);
  const [saveError, setSaveError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [demoLoaded, setDemoLoaded] = useState('');
  const [preference, setPreference] = useState(() => theme.read());
  /** Set once a save succeeded: the screen is leaving, Back must not close it a second time. */
  const leavingRef = useRef(false);
  const backRef = useRef<HTMLButtonElement>(null);
  const licensesRef = useRef<HTMLButtonElement>(null);
  const wordsRef = useRef<HTMLButtonElement>(null);
  /** Where "Discard" goes, and which button gets the focus back on "Keep editing". */
  const pendingLeaveRef = useRef<{
    readonly to: () => void;
    readonly from: { readonly current: HTMLButtonElement | null };
  }>({ to: onClose, from: backRef });
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const inputRefs = useRef(new Map<SettingsField, HTMLInputElement>());

  useEffect(() => {
    let active = true;
    settings.get().then(
      (current) => {
        if (!active) return;
        setStored(toValues(current));
        setValues(toValues(current));
      },
      () => {
        if (!active) return;
        setLoadError(true);
        setStored(toValues(DEFAULT_SETTINGS));
        setValues(toValues(DEFAULT_SETTINGS));
      },
    );
    return () => {
      active = false;
    };
  }, [settings]);

  useEffect(() => {
    if (confirmingDiscard) keepEditingRef.current?.focus();
  }, [confirmingDiscard]);

  const dirty = stored !== undefined && values !== undefined && !sameValues(stored, values);

  /** Leaves the screen, asking "Discard changes?" first when there are unsaved changes. */
  function leave(to: () => void, from: { readonly current: HTMLButtonElement | null }) {
    if (leavingRef.current) return;
    if (dirty) {
      pendingLeaveRef.current = { to, from };
      setConfirmingDiscard(true);
    } else {
      to();
    }
  }

  function back() {
    leave(onClose, backRef);
  }

  function keepEditing() {
    setConfirmingDiscard(false);
    pendingLeaveRef.current.from.current?.focus();
  }

  function onDialogKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      keepEditing();
    }
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (values === undefined || saving || leavingRef.current) return;
    setSaveError(false);
    const input = toInput(values);
    const valid = validateSettings(input);
    if (!valid.ok) {
      setErrors(valid.error);
      const first = valid.error[0];
      if (first) inputRefs.current.get(first.field)?.focus();
      return;
    }
    setErrors([]);
    setSaving(true);
    try {
      const result = await settings.save(input);
      if (result.ok) {
        leavingRef.current = true;
        onClose();
        return;
      }
      if (result.error.kind === 'invalid') {
        setErrors(result.error.errors);
      } else {
        setSaveError(true);
      }
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  const errorFor = (field: SettingsField) => errors.find((e) => e.field === field);

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Settings" titleId={titleId} onBack={back} backRef={backRef} />

      {/* Outside the form: it does not depend on the stored values, so it shows while loading. */}
      <p className="text-sm text-ink-soft">{DEVICE_LOCAL}</p>

      {values === undefined ? (
        <p role="status">Loading…</p>
      ) : (
        <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-1 flex-col gap-5">
          {loadError && (
            <p role="alert" className="text-pen">
              {LOAD_FAILED}
            </p>
          )}
          {FIELDS.map(({ field, label, help }) => {
            const inputId = `${id}-${field}`;
            const helpId = `${inputId}-help`;
            const errorId = `${inputId}-error`;
            const error = errorFor(field);
            const describedBy = [help && helpId, error && errorId].filter(Boolean).join(' ');
            return (
              <div key={field} className="flex flex-col gap-1">
                <label htmlFor={inputId} className="font-medium">
                  {label}
                </label>
                {/* text-base (16 px): iOS Safari zooms into smaller form controls on focus. */}
                <input
                  ref={(el) => {
                    if (el) inputRefs.current.set(field, el);
                    else inputRefs.current.delete(field);
                  }}
                  id={inputId}
                  type="number"
                  inputMode="numeric"
                  step={1}
                  value={values[field]}
                  onChange={(e) => {
                    setValues({ ...values, [field]: e.target.value });
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={describedBy === '' ? undefined : describedBy}
                  className="min-h-11 touch-manipulation rounded-lg border border-grid-strong bg-transparent px-3 text-base aria-invalid:border-pen"
                />
                {help && (
                  <p id={helpId} className="text-sm text-ink-soft">
                    {help}
                  </p>
                )}
                {error && (
                  <p id={errorId} className="text-sm font-medium text-pen">
                    {errorText(error)}
                  </p>
                )}
              </div>
            );
          })}

          <div className="mt-auto flex flex-col gap-3">
            {saveError && (
              <p role="alert" className="text-pen">
                {SAVE_FAILED}
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                setValues(toValues(DEFAULT_SETTINGS));
                setErrors([]);
              }}
              className="min-h-11 touch-manipulation rounded-lg border border-grid-strong font-medium"
            >
              Reset to defaults
            </button>
            <button type="submit" disabled={saving} className={`${BIG_BUTTON} bg-primary`}>
              Save
            </button>
          </div>
        </form>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Appearance</legend>
        <div className="grid grid-cols-3 gap-2">
          {THEMES.map(({ value, label }) => (
            <label
              key={value}
              className="flex min-h-11 touch-manipulation items-center justify-center rounded-lg border border-grid-strong font-medium has-checked:border-pen has-checked:bg-pen-soft has-focus-visible:outline-3 has-focus-visible:outline-indigo"
            >
              <input
                type="radio"
                name={`${id}-theme`}
                value={value}
                checked={preference === value}
                onChange={() => {
                  theme.set(value);
                  setPreference(value);
                }}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {(demo || onOpenWords) && (
        <section aria-labelledby={`${id}-words`} className="flex flex-col gap-2">
          <h2 id={`${id}-words`} className="font-semibold">
            Your words
          </h2>
          {onOpenWords && (
            <button
              ref={wordsRef}
              type="button"
              onClick={() => {
                leave(onOpenWords, wordsRef);
              }}
              className="min-h-11 touch-manipulation rounded-lg border border-grid-strong font-medium"
            >
              Manage words & decks
            </button>
          )}
          {demo && (
            <DemoDeckButton
              repos={demo}
              onLoaded={(summary) => {
                setDemoLoaded(demoText(summary));
              }}
              className="min-h-11 touch-manipulation rounded-lg border border-grid-strong font-medium disabled:opacity-50"
            />
          )}
          <p role="status" className="min-h-5 text-sm text-ink-soft">
            {demoLoaded}
          </p>
        </section>
      )}

      <button
        ref={licensesRef}
        type="button"
        onClick={() => {
          leave(onOpenLicenses, licensesRef);
        }}
        className="min-h-11 touch-manipulation self-center rounded-lg px-3 text-sm font-medium text-pen underline"
      >
        Open-source licences
      </button>

      {confirmingDiscard && (
        <div className="fixed inset-0 z-10 flex items-end justify-center bg-black/50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            onKeyDown={onDialogKeyDown}
            className="flex w-full max-w-md flex-col gap-3 rounded-xl bg-paper-raised p-4"
          >
            <p id={dialogTitleId} className="text-lg font-semibold">
              Discard changes?
            </p>
            <button
              type="button"
              onClick={() => {
                pendingLeaveRef.current.to();
              }}
              className={`${BIG_BUTTON} bg-primary`}
            >
              Discard
            </button>
            <button
              ref={keepEditingRef}
              type="button"
              onClick={keepEditing}
              className="min-h-14 touch-manipulation rounded-xl border-2 border-grid-strong text-lg font-semibold"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
