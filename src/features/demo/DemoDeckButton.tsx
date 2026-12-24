import { useRef, useState } from 'react';
import { DEMO_WORDS } from '../../domain/demoDeck.ts';
import type { CommitSummary } from '../../db/repositories/index.ts';
import { loadDemoDeck, type DemoRepos } from './loadDemoDeck.ts';

interface Props {
  readonly repos: DemoRepos;
  readonly onLoaded: (summary: CommitSummary) => void;
  readonly className: string;
}

const FAILED = 'The demo deck could not be saved on this device. Try again.';

/** One tap to get 20 words to study (home, import and settings). */
export function DemoDeckButton({ repos, onLoaded, className }: Props) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // A ref as well: two taps in one frame must not load (and create the deck) twice.
  const busyRef = useRef(false);

  async function load() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const result = await loadDemoDeck(repos);
      if (result.ok) onLoaded(result.value);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" disabled={busy} onClick={() => void load()} className={className}>
        {busy ? 'Loading words…' : `Load HSK1 Demo Deck (${String(DEMO_WORDS.length)} words)`}
      </button>
      {failed && (
        <p role="alert" className="text-pen">
          {FAILED}
        </p>
      )}
    </>
  );
}
