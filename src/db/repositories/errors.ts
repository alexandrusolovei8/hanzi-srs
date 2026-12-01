import type { SchedulerError } from '../../domain/scheduler.ts';
import type { ValidationError } from '../../domain/validation.ts';

/** Expected failures of repository operations (returned as Result errors, never thrown). */
export type RepoError =
  | { readonly kind: 'validation'; readonly errors: readonly ValidationError[] }
  | { readonly kind: 'not-found'; readonly id: string }
  | { readonly kind: 'duplicate'; readonly existingId: string }
  | { readonly kind: 'scheduler'; readonly error: SchedulerError }
  /** The row changed since it was read (another tab, a merge); nothing was written. */
  | { readonly kind: 'stale'; readonly id: string }
  /** The transaction failed and was rolled back (e.g. a storage error). Nothing was written. */
  | { readonly kind: 'write-failed'; readonly message: string };
