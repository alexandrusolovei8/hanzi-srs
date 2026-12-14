// The cloud sync round trip (SPEC §5 "Cloud sync"): pull the server copy, merge it on this device,
// push the merged data if the server lacks some of it. The server keeps ONE copy per user with a
// version number; a push only replaces the version it was based on, so two devices syncing at
// the same time never overwrite each other: the loser pulls again and merges the winner's copy.
import type { SyncMergeError, SyncMergeOptions, SyncMergeResult } from '../../db/backup/sync.ts';
import type { MergeSummary } from '../../db/backup/merge.ts';
import { err, ok, type Result } from '../../domain/result.ts';

/** The server copy: a backup object and the version it is at (1, 2, …). */
export interface RemoteCopy {
  readonly data: unknown;
  readonly version: number;
}

export type RemoteError =
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'offline' }
  | { readonly kind: 'server'; readonly message: string };

/** The server side, behind a port so the round trip is tested without a network. */
export interface SyncRemote {
  /** The server copy, or undefined when this account has none yet. */
  pull(): Promise<Result<RemoteCopy | undefined, RemoteError>>;
  /**
   * Replaces the server copy with `data` if it is still at `basedOn` (0: there was none);
   * `conflict` when another device pushed in between (nothing was replaced).
   */
  push(data: unknown, basedOn: number): Promise<Result<'saved' | 'conflict', RemoteError>>;
}

/** The device side (the backup repository). */
export interface SyncLocal {
  syncMerge(
    remote: unknown,
    options?: SyncMergeOptions,
  ): Promise<Result<SyncMergeResult, SyncMergeError>>;
  markSynced(): Promise<number>;
}

export type SyncError =
  | { readonly kind: 'remote'; readonly error: RemoteError }
  | { readonly kind: 'local'; readonly error: SyncMergeError }
  /** Other devices kept pushing between our pull and push; trying again later will work. */
  | { readonly kind: 'busy' };

export interface SyncOutcome {
  /** The merge that changed this device, if any (the last one when the round trip repeated). */
  readonly merge?: MergeSummary;
  /** Whether this device's data went up to the server. */
  readonly uploaded: boolean;
  readonly syncedAt: number;
}

/** Pull–merge–push rounds before giving up with `busy`. */
export const MAX_SYNC_ROUNDS = 3;

export async function runSync(
  local: SyncLocal,
  remote: SyncRemote,
  options: SyncMergeOptions = {},
): Promise<Result<SyncOutcome, SyncError>> {
  let merge: MergeSummary | undefined;
  for (let round = 0; round < MAX_SYNC_ROUNDS; round++) {
    const pulled = await remote.pull();
    if (!pulled.ok) return err({ kind: 'remote', error: pulled.error });

    const merged = await local.syncMerge(pulled.value?.data, options);
    if (!merged.ok) return err({ kind: 'local', error: merged.error });
    if (merged.value.merge?.applied === true || merge === undefined) merge = merged.value.merge;

    const { upload } = merged.value;
    let uploaded = false;
    if (upload !== undefined) {
      const pushed = await remote.push(upload, pulled.value?.version ?? 0);
      if (!pushed.ok) return err({ kind: 'remote', error: pushed.error });
      if (pushed.value === 'conflict') continue;
      uploaded = true;
    }
    const syncedAt = await local.markSynced();
    return ok({ ...(merge === undefined ? {} : { merge }), uploaded, syncedAt });
  }
  return err({ kind: 'busy' });
}
