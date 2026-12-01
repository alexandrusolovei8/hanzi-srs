// Waits for the pending rating before showing a screen that reads or replaces data (SPEC §5
// "Review session": home counts, export, merge, restore, "Undo merge" and CSV import). The review
// screen tracks it from the moment it is created, so the gate knows about it before that screen
// unmounts.
import { useEffect, useState, type ReactNode } from 'react';
import { LAST_RATING_NOT_SAVED, type SaveBarrier } from './saveBarrier.ts';

interface Props {
  readonly barrier: SaveBarrier;
  readonly children: ReactNode;
}

/** Mount it with a `key` per screen: each screen waits once, when it is shown. */
export function SaveGate({ barrier, children }: Props) {
  // Nothing to wait for (the usual case): show the screen at once, without a flash of "Saving".
  const [outcome, setOutcome] = useState<'saved' | 'failed' | 'idle' | undefined>(() =>
    barrier.idle() ? 'idle' : undefined,
  );

  useEffect(() => {
    if (outcome !== undefined) return;
    let active = true;
    void barrier.settled().then((result) => {
      if (active) setOutcome(result ?? 'idle');
    });
    return () => {
      active = false;
    };
  }, [barrier, outcome]);

  if (outcome === undefined) return <p role="status">Saving your last rating…</p>;
  return (
    <>
      {outcome === 'failed' && (
        <p role="alert" className="mb-4 rounded-lg border-2 border-red-700 p-3">
          {LAST_RATING_NOT_SAVED}
        </p>
      )}
      {children}
    </>
  );
}
