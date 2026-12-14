// One cloud-sync step on this device (SPEC §5 "Cloud sync"): merge the server copy into the device
// data with the same rules, checks and undo snapshot as "Merge backup", then tell whether the
// server copy lacks anything this device has. The network part lives in features/sync.
import type { EntityDeps } from '../../domain/entity.ts';
import { planMerge, type HiddenWord, type SyncData } from '../../domain/merge.ts';
import { err, ok, type Result } from '../../domain/result.ts';
import type { HanziDb } from '../database.ts';
import { exportBackup, prepareBackup, readSyncData } from './backup.ts';
import type { Backup, BackupError } from './format.ts';
import { mergeBackup, planWrites, type MergeSummary } from './merge.ts';

export type SyncMergeError =
  | BackupError
  /**
   * Merging the server copy would hide or deactivate words on this device (a duplicate changed
   * more recently elsewhere). Nothing was written; sync again with these ids accepted to go on.
   */
  | { readonly kind: 'needs-confirmation'; readonly words: readonly HiddenWord[] };

export interface SyncMergeResult {
  /** The merge of the server copy; absent when the server had no copy yet. */
  readonly merge?: MergeSummary;
  /** All device data, to upload because the server copy lacks some of it; absent if up to date. */
  readonly upload?: Backup;
}

export interface SyncMergeOptions {
  /** Ids of the words the user accepted to hide (from an earlier `needs-confirmation`). */
  readonly acceptedHiddenWords?: readonly string[];
}

const NO_DATA: SyncData = { decks: [], words: [], cards: [], reviewLogs: [] };

/**
 * Merges `remote` (a backup object from the server, or undefined when there is none) into the
 * device data in one transaction, then reads the merged data back. `upload` is set only when
 * merging it into the server copy would change that copy, so devices that are in step upload
 * nothing.
 */
export async function mergeForSync(
  db: HanziDb,
  remote: unknown,
  deps: EntityDeps,
  options: SyncMergeOptions = {},
): Promise<Result<SyncMergeResult, SyncMergeError>> {
  let remoteData = NO_DATA;
  let merge: MergeSummary | undefined;
  if (remote !== undefined) {
    const prepared = prepareBackup(remote);
    if (!prepared.ok) return prepared;
    remoteData = prepared.value;

    // Ask first, as the Merge screen's preview does: mergeBackup only refuses with hanzi, and
    // the user has to accept the ids. mergeBackup checks again against the data of that moment.
    const local = await db.transaction('r', [db.decks, db.words, db.cards, db.reviewLogs], () =>
      readSyncData(db),
    );
    const { diagnostics } = planMerge(local, remoteData);
    const accepted = new Set(options.acceptedHiddenWords ?? []);
    const unaccepted = [
      ...diagnostics.studiedWordsDeactivated,
      ...diagnostics.wordsHiddenByDeletedCopy,
    ].filter((w) => !accepted.has(w.id));
    if (unaccepted.length > 0) return err({ kind: 'needs-confirmation', words: unaccepted });

    const merged = await mergeBackup(db, remote, deps, {
      acceptedHiddenWords: [...accepted],
    });
    if (!merged.ok) return merged;
    merge = merged.value;
  }

  const local = await exportBackup(db, deps.clock);
  const upload = planWrites(planMerge(remoteData, local)) ? local : undefined;
  return ok({
    ...(merge === undefined ? {} : { merge }),
    ...(upload === undefined ? {} : { upload }),
  });
}
