import { describe, expect, it, vi } from 'vitest';
import { watchForAppUpdates } from './updates.ts';

function fakeServiceWorkers(controlled: boolean, update = vi.fn(() => Promise.resolve())) {
  const target = new EventTarget();
  const registration = { update } as unknown as ServiceWorkerRegistration;
  const sw = {
    controller: controlled ? ({} as ServiceWorker) : null,
    getRegistration: vi.fn(() => Promise.resolve(registration)),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  return { sw, update, takeControl: () => target.dispatchEvent(new Event('controllerchange')) };
}

function fakeDocument() {
  const target = new EventTarget();
  const doc = {
    visibilityState: 'hidden' as DocumentVisibilityState,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  const show = () => {
    doc.visibilityState = 'visible';
    target.dispatchEvent(new Event('visibilitychange'));
  };
  const hide = () => {
    doc.visibilityState = 'hidden';
    target.dispatchEvent(new Event('visibilitychange'));
  };
  return { doc, show, hide };
}

describe('watchForAppUpdates', () => {
  it('reports a new version taking over a page that an older one controlled', () => {
    const { sw, takeControl } = fakeServiceWorkers(true);
    const onUpdate = vi.fn();
    watchForAppUpdates(onUpdate, sw, fakeDocument().doc);
    takeControl();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('does not report the first install, only later versions', () => {
    const { sw, takeControl } = fakeServiceWorkers(false);
    const onUpdate = vi.fn();
    watchForAppUpdates(onUpdate, sw, fakeDocument().doc);
    takeControl();
    expect(onUpdate).not.toHaveBeenCalled();
    takeControl();
    expect(onUpdate).toHaveBeenCalledOnce();
  });

  it('checks for an update each time the app comes back to the foreground', async () => {
    const { sw, update } = fakeServiceWorkers(true);
    const { doc, show, hide } = fakeDocument();
    watchForAppUpdates(vi.fn(), sw, doc);
    hide();
    show();
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    show();
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledTimes(2);
    });
  });

  it('ignores a failed update check (offline)', async () => {
    const update = vi.fn(() => Promise.reject(new Error('offline')));
    const { sw } = fakeServiceWorkers(true, update);
    const { doc, show } = fakeDocument();
    watchForAppUpdates(vi.fn(), sw, doc);
    show();
    await vi.waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
  });

  it('copes with no registration yet', async () => {
    const { sw } = fakeServiceWorkers(true);
    sw.getRegistration.mockResolvedValueOnce(undefined as unknown as ServiceWorkerRegistration);
    const { doc, show } = fakeDocument();
    watchForAppUpdates(vi.fn(), sw, doc);
    show();
    await vi.waitFor(() => {
      expect(sw.getRegistration).toHaveBeenCalledOnce();
    });
  });

  it('stops watching when asked', () => {
    const { sw, update, takeControl } = fakeServiceWorkers(true);
    const { doc, show } = fakeDocument();
    const onUpdate = vi.fn();
    const stop = watchForAppUpdates(onUpdate, sw, doc);
    stop();
    takeControl();
    show();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('does nothing without service workers', () => {
    const stop = watchForAppUpdates(vi.fn(), undefined, fakeDocument().doc);
    expect(stop).not.toThrow();
  });
});
