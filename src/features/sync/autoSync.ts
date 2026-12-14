// Automatic cloud sync (SPEC §5 "Cloud sync"): the App asks for a sync when it opens, when it
// comes back to the foreground and when a review ends; this module decides whether one runs and
// turns the result into a short status for the home screen. It never hides words on its own:
// that needs the user's confirmation on the Sync screen.
import type { Clock } from '../../domain/clock.ts';
import type { SyncConnection } from '../../platform/supabaseSync.ts';
import { runSync, type SyncLocal } from './runSync.ts';

export type AutoSyncReason = 'start' | 'foreground' | 'review-done';

export type AutoSyncStatus =
  /** Not signed in on this device, or sync never ran: nothing to show. */
  | { readonly kind: 'idle' }
  | { readonly kind: 'syncing' }
  | { readonly kind: 'synced'; readonly at: number; readonly changed: boolean }
  | { readonly kind: 'offline' }
  /** Something the user has to look at on the Sync screen (confirm, sign in again, error). */
  | { readonly kind: 'attention' };

/** Coming back to the app syncs again only after this long; start and review-done always do. */
export const FOREGROUND_INTERVAL_MS = 5 * 60_000;

export interface AutoSyncDeps {
  readonly local: SyncLocal;
  readonly connect: () => Promise<SyncConnection>;
  readonly clock: Clock;
}

export interface AutoSync {
  /**
   * Syncs if the device is signed in and the reason allows it now. Resolves to the new status,
   * or undefined when nothing ran (signed out, throttled, or a sync was already running).
   */
  run(reason: AutoSyncReason, onStart?: () => void): Promise<AutoSyncStatus | undefined>;
}

export function createAutoSync({ local, connect, clock }: AutoSyncDeps): AutoSync {
  let running = false;
  let lastAttemptAt: number | undefined;

  return {
    async run(reason, onStart) {
      if (running) return undefined;
      const now = clock.now();
      if (
        reason === 'foreground' &&
        lastAttemptAt !== undefined &&
        now - lastAttemptAt < FOREGROUND_INTERVAL_MS
      ) {
        return undefined;
      }
      running = true;
      lastAttemptAt = now;
      try {
        const connection = await connect();
        if ((await connection.account.email()) === undefined) return undefined;
        onStart?.();
        const result = await runSync(local, connection.remote);
        if (result.ok) {
          return {
            kind: 'synced',
            at: result.value.syncedAt,
            changed: result.value.merge?.applied === true,
          };
        }
        const error = result.error;
        if (error.kind === 'remote' && error.error.kind === 'offline') return { kind: 'offline' };
        // Another device was syncing: the next trigger will catch up, no need to alarm.
        if (error.kind === 'busy') return undefined;
        return { kind: 'attention' };
      } catch {
        // The sync code could not load (offline before it was cached): try again next time.
        return { kind: 'offline' };
      } finally {
        running = false;
      }
    },
  };
}
