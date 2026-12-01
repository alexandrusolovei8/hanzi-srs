import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createSaveBarrier, type SaveOutcome } from './saveBarrier.ts';
import { SaveGate } from './SaveGate.tsx';

function heldSave() {
  let settle: (outcome: SaveOutcome) => void = () => undefined;
  const promise = new Promise<SaveOutcome>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

describe('SaveGate (SPEC §5 "Review session": data operations wait for the pending save)', () => {
  it('shows the screen at once when no save is pending', () => {
    render(
      <SaveGate barrier={createSaveBarrier()}>
        <p>Home</p>
      </SaveGate>,
    );
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('waits for a pending save before showing the screen (saved)', async () => {
    const barrier = createSaveBarrier();
    const save = heldSave();
    barrier.track(save.promise);
    render(
      <SaveGate barrier={barrier}>
        <p>Home</p>
      </SaveGate>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Saving your last rating…');
    expect(screen.queryByText('Home')).toBeNull();
    save.settle('saved');
    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('goes on after a failed save and says the last rating could not be saved', async () => {
    const barrier = createSaveBarrier();
    const save = heldSave();
    barrier.track(save.promise);
    render(
      <SaveGate barrier={barrier}>
        <p>Restore</p>
      </SaveGate>,
    );
    expect(screen.queryByText('Restore')).toBeNull();
    save.settle('failed');
    expect(await screen.findByText('Restore')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Your last rating could not be saved.');
  });
});
