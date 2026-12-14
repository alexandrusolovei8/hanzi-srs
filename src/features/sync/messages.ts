// User-facing text of the Sync screen.
import { describeBackupError } from '../../db/backup/messages.ts';
import type { AutoSyncStatus } from './autoSync.ts';
import type { SyncError, SyncOutcome } from './runSync.ts';

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/** What a finished sync did, in one or two sentences. */
export function describeOutcome(outcome: SyncOutcome): string {
  const merge = outcome.merge;
  const parts: string[] = [];
  if (merge?.applied === true) {
    const { words, reviewLogsAdded } = merge.changes;
    const received = [
      words.added > 0 ? plural(words.added, 'new word', 'new words') : '',
      words.updated > 0 ? plural(words.updated, 'changed word', 'changed words') : '',
      reviewLogsAdded > 0 ? plural(reviewLogsAdded, 'review', 'reviews') : '',
    ].filter((p) => p !== '');
    parts.push(
      received.length > 0
        ? `From your other devices: ${received.join(', ')}.`
        : 'Updated with the changes from your other devices.',
    );
  }
  if (outcome.uploaded) parts.push('Your changes on this device are saved in the cloud.');
  return parts.length > 0
    ? `Synced. ${parts.join(' ')}`
    : 'Synced. Everything was already up to date.';
}

/** Why a sync failed; the data on this device was not changed unless it says so. */
export function describeSyncError(error: SyncError): string {
  switch (error.kind) {
    case 'busy':
      return 'Another device was syncing at the same time. Try again in a moment.';
    case 'remote':
      switch (error.error.kind) {
        case 'offline':
          return 'You are offline. Your data is safe on this device; sync again when you are online.';
        case 'signed-out':
          return 'Your session has expired. Sign in again to sync.';
        case 'server':
          return `The sync server could not be reached (${error.error.message}). Your data on this device was not changed by this error. Try again later.`;
      }
      break;
    case 'local':
      if (error.error.kind === 'needs-confirmation') {
        return `Syncing would hide ${plural(error.error.words.length, 'word', 'words')} on this device: ${error.error.words.map((w) => w.hanzi).join(', ')}. A copy of the same word was changed or deleted more recently on another device.`;
      }
      return `The copy in the cloud could not be used: ${describeBackupError(error.error)}`;
  }
}

/** "14 Dec 2026, 17:05" in the app's time zone. */
export function formatSyncTime(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
}

/** The short sync status under the home screen's Sync button; empty when there is none. */
export function describeAutoSyncStatus(status: AutoSyncStatus, timeZone: string): string {
  switch (status.kind) {
    case 'idle':
      return '';
    case 'syncing':
      return 'Syncing…';
    case 'synced':
      return `Synced ${new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(status.at)}`;
    case 'offline':
      return 'Offline: will sync later';
    case 'attention':
      return 'Sync needs attention: open Sync';
  }
}
