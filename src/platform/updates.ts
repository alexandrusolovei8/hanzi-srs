// New app versions (service worker updates). The service worker activates a new version as soon as
// it is installed (skipWaiting + clientsClaim in vite.config.ts); this module tells the app when
// that happened, so it can reload into the new code, and asks for an update check whenever the app
// comes back to the foreground: an installed iPhone app is resumed far more often than launched.

type ServiceWorkers = Pick<
  ServiceWorkerContainer,
  'controller' | 'getRegistration' | 'addEventListener' | 'removeEventListener'
>;
type VisibilityEvents = Pick<
  Document,
  'visibilityState' | 'addEventListener' | 'removeEventListener'
>;

/**
 * Calls `onUpdate` when a new version of the app takes control of this page. The first install
 * (no previous version) is not an update. Returns a function that stops watching. Does nothing
 * where service workers are missing (tests, old browsers, private modes).
 */
export function watchForAppUpdates(
  onUpdate: () => void,
  serviceWorkers: ServiceWorkers | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.serviceWorker,
  doc: VisibilityEvents | undefined = typeof document === 'undefined' ? undefined : document,
): () => void {
  if (!serviceWorkers) return () => undefined;
  const sw = serviceWorkers;
  let controlled = sw.controller !== null;

  const onControllerChange = () => {
    if (controlled) onUpdate();
    controlled = true;
  };
  const onVisible = () => {
    if (doc?.visibilityState !== 'visible') return;
    // Best effort: offline or a failed check just means trying again next time.
    sw.getRegistration()
      .then((registration) => registration?.update())
      .catch(() => undefined);
  };

  sw.addEventListener('controllerchange', onControllerChange);
  doc?.addEventListener('visibilitychange', onVisible);
  return () => {
    sw.removeEventListener('controllerchange', onControllerChange);
    doc?.removeEventListener('visibilitychange', onVisible);
  };
}
