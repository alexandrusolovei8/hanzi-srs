import { describe, expect, it } from 'vitest';
import { createSaveBarrier, type SaveOutcome } from './saveBarrier.ts';

function deferred() {
  let resolve: (outcome: SaveOutcome) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<SaveOutcome>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('save barrier (SPEC §5 "Review session": data operations wait for the pending save)', () => {
  it('resolves at once with undefined when nothing was tracked', async () => {
    const barrier = createSaveBarrier();
    expect(barrier.idle()).toBe(true);
    expect(await barrier.settled()).toBeUndefined();
  });

  it('is not idle from a tracked save until settled() reports it', async () => {
    const barrier = createSaveBarrier();
    barrier.track(Promise.resolve('saved'));
    expect(barrier.idle()).toBe(false);
    expect(await barrier.settled()).toBe('saved');
    expect(barrier.idle()).toBe(true);
  });

  it('waits for a tracked save and reports its outcome once', async () => {
    const barrier = createSaveBarrier();
    const save = deferred();
    barrier.track(save.promise);
    let done = false;
    const settled = barrier.settled().then((outcome) => {
      done = true;
      return outcome;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    save.resolve('saved');
    expect(await settled).toBe('saved');
    expect(await barrier.settled()).toBeUndefined(); // reported once
  });

  it('reports a failure, including a rejected save, and waits for saves tracked meanwhile', async () => {
    const barrier = createSaveBarrier();
    const first = deferred();
    const second = deferred();
    barrier.track(first.promise);
    const settled = barrier.settled();
    barrier.track(second.promise);
    first.resolve('saved');
    second.reject(new Error('QuotaExceededError'));
    expect(await settled).toBe('failed');
  });

  it('a discarded rating (Undo, "Discard rating") is not a failure', async () => {
    const barrier = createSaveBarrier();
    barrier.track(Promise.resolve('discarded'));
    barrier.track(Promise.resolve('saved'));
    expect(await barrier.settled()).toBe('saved');
    barrier.track(Promise.resolve('discarded'));
    expect(await barrier.settled()).toBe('saved');
  });
});
