import { useEffect, useId, useState } from 'react';
import { loadLicenses } from '../../platform/licenses.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';

export interface LicensesScreenProps {
  /** Back to Settings, where the screen is opened from. */
  readonly onBack: () => void;
  /** Injectable for tests; reads the precached THIRD_PARTY_LICENSES.txt by default. */
  readonly loadText?: (() => Promise<string>) | undefined;
}

/**
 * The licences and notices of the open-source packages in the app (generated at build time).
 * Loaded lazily from Settings; works offline because the service worker precaches the file.
 */
export default function LicensesScreen({ onBack, loadText = loadLicenses }: LicensesScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  /** Bumped by "Try again" to run the effect again. */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadText().then(
      (value) => {
        if (!active) return;
        setText(value);
        setFailed(false);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [loadText, attempt]);

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader
        title="Open-source licences"
        titleId={titleId}
        onBack={onBack}
        backLabel="Settings"
      />
      <p className="text-sm text-neutral-600 dark:text-neutral-300">
        Hanzi SRS is open source (MIT licence) and includes code from the packages below. Their
        licences and notices are reproduced in full.
      </p>
      <p className="text-sm text-neutral-600 dark:text-neutral-300">
        Stroke-order data comes from{' '}
        <a
          href="https://github.com/chanind/hanzi-writer-data"
          className="underline underline-offset-2"
        >
          hanzi-writer-data
        </a>{' '}
        (derived from Make Me a Hanzi and the Arphic fonts), shipped unmodified under the{' '}
        <a
          href={`${import.meta.env.BASE_URL}data/strokes/ARPHICPL.TXT`}
          className="underline underline-offset-2"
        >
          Arphic Public License
        </a>
        .
      </p>

      {failed ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border-2 border-red-700 p-3">
          <p>The licences could not be loaded. Try again.</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
            className="min-h-11 touch-manipulation self-start rounded-lg border border-neutral-500 px-4 font-medium"
          >
            Try again
          </button>
        </div>
      ) : text === undefined ? (
        <p role="status">Loading…</p>
      ) : (
        <pre
          tabIndex={0}
          aria-label="Licence texts"
          className="overflow-x-hidden rounded-lg border border-neutral-300 p-3 font-mono text-xs break-words whitespace-pre-wrap dark:border-neutral-700"
        >
          {text}
        </pre>
      )}
    </section>
  );
}
