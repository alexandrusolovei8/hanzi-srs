import type { BackupError } from './format.ts';

/** How many validation issues are listed before "and N more". */
const MAX_LISTED_ISSUES = 3;

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** User-facing explanation of why a backup could not be restored. Data is never changed then. */
export function describeBackupError(error: BackupError): string {
  switch (error.kind) {
    case 'file-too-large':
      return `The file is ${formatMegabytes(error.bytes)}; the limit is ${formatMegabytes(error.maxBytes)}. Choose a Hanzi SRS backup file.`;
    case 'read-failed':
      return 'The file could not be read. If it is in iCloud Drive, open it in the Files app first so it downloads, then choose it again.';
    case 'not-utf8':
    case 'invalid-json':
      return 'This file is not a Hanzi SRS backup (it is not valid JSON). Choose the .json file created by "Export backup".';
    case 'unsupported-version':
      return `This backup was made by a newer version of the app (format ${String(error.found)}; this version reads up to ${String(error.supported)}). Update the app and try again.`;
    case 'invalid': {
      const listed = error.issues
        .slice(0, MAX_LISTED_ISSUES)
        .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message));
      const more = error.issues.length - listed.length;
      const suffix = more > 0 ? ` (and ${String(more)} more)` : '';
      return `The backup file is damaged or incomplete: ${listed.join('; ')}${suffix}.`;
    }
    case 'write-failed':
      return `The backup could not be saved on this device (${error.message}). Your current data was not changed.`;
    case 'storage-full':
      return 'This device does not have enough free storage (a copy of your current data is kept before merging, so it can be undone). Nothing was changed. Free up space and try again.';
    case 'unconfirmed-hiding':
      return `The data on this device changed since the preview, and merging would now hide words you have not confirmed: ${error.hanzi.join(', ')}. Nothing was changed. Check the updated preview.`;
    case 'log-conflict':
      return `This backup is damaged or was edited: ${error.logIds.length === 1 ? '1 review in it has' : `${String(error.logIds.length)} reviews in it have`} the same id as a review on this device but different content. Reviews are never rewritten, so nothing was merged. Use a backup file exported by the app.`;
    case 'undo-unavailable':
      return 'Some data on this device is damaged, so this merge could not be undone. Nothing was changed. Confirm that you want to merge without the option to undo.';
    case 'no-snapshot':
      return 'There is no merge to undo any more. Your current data was not changed.';
  }
}
