type PersistApi = Partial<Pick<StorageManager, 'persist' | 'persisted'>>;

/**
 * Asks the browser not to evict this app's storage (SPEC §8). Best effort: iOS may still evict
 * it, the API may be missing, and the browser may say no without asking. Never throws.
 * Returns whether storage is persistent afterwards.
 */
export async function requestPersistentStorage(
  storage: PersistApi | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.storage,
): Promise<boolean> {
  try {
    if (!storage?.persist) return false;
    if (storage.persisted && (await storage.persisted())) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}
