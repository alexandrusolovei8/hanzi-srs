import { useEffect, useId, useState } from 'react';
import type { HiddenWord } from '../../domain/merge.ts';
import type { SyncAccount, SyncConnection } from '../../platform/supabaseSync.ts';
import { ScreenHeader } from '../../ui/ScreenHeader.tsx';
import { describeOutcome, describeSyncError, formatSyncTime } from './messages.ts';
import { runSync, type SyncLocal } from './runSync.ts';

export interface SyncScreenProps {
  readonly backup: SyncLocal & { lastSyncAt(): Promise<number | undefined> };
  /** Opens the connection to the sync server (loads supabase-js on first use). */
  readonly connect: () => Promise<SyncConnection>;
  readonly timeZone: string;
  readonly onClose: () => void;
}

const SIGN_IN_FAILED = 'Signing in failed unexpectedly. Check your connection and try again.';
const SIGN_OUT_FAILED = 'Signing out failed. You are still signed in on this device; try again.';
const SYNC_FAILED =
  'Sync failed unexpectedly. Your data on this device is safe. Check your connection and try again.';

type View =
  | { readonly kind: 'loading' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'signed-in'; readonly email: string };

const PRIMARY =
  'min-h-14 touch-manipulation rounded-xl bg-red-700 px-4 text-lg font-semibold text-white disabled:opacity-50';
const SECONDARY =
  'min-h-11 touch-manipulation rounded-lg border border-neutral-500 px-3 font-medium disabled:opacity-50';
const INPUT =
  'min-h-11 rounded-lg border border-neutral-400 bg-white px-3 text-base dark:bg-neutral-900';

/**
 * Cloud sync: sign in once per device, then "Sync now" pulls the copy in the cloud, merges it
 * with the data on this device (same rules as "Merge backup") and saves the result back.
 */
export default function SyncScreen({ backup, connect, timeZone, onClose }: SyncScreenProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const [connection, setConnection] = useState<SyncConnection>();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [lastSyncAt, setLastSyncAt] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  /** An action that threw (network, storage): shown as an alert until the next action. */
  const [failure, setFailure] = useState<string>();
  const [toConfirm, setToConfirm] = useState<readonly HiddenWord[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    let active = true;
    connect()
      .then(async (opened) => {
        const [signedIn, last] = await Promise.all([opened.account.email(), backup.lastSyncAt()]);
        return { opened, signedIn, last };
      })
      .then(
        ({ opened, signedIn, last }) => {
          if (!active) return;
          setConnection(opened);
          setLastSyncAt(last);
          setView(
            signedIn === undefined
              ? { kind: 'signed-out' }
              : { kind: 'signed-in', email: signedIn },
          );
        },
        () => {
          if (active) setView({ kind: 'unavailable' });
        },
      );
    return () => {
      active = false;
    };
  }, [connect, backup]);

  async function signIn(account: SyncAccount, event: { preventDefault(): void }) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    setFailure(undefined);
    try {
      const result = await account.signIn(email, password);
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      setPassword('');
      setView({ kind: 'signed-in', email: result.value });
      setMessage('Signed in. Tap "Sync now" to bring this device in step with the others.');
    } catch {
      setFailure(SIGN_IN_FAILED);
    } finally {
      setBusy(false);
    }
  }

  async function signOut(account: SyncAccount) {
    setBusy(true);
    setFailure(undefined);
    try {
      await account.signOut();
      setToConfirm([]);
      setView({ kind: 'signed-out' });
      setMessage('Signed out on this device. Your data stays here.');
    } catch {
      setFailure(SIGN_OUT_FAILED);
    } finally {
      setBusy(false);
    }
  }

  async function sync(accepted: readonly HiddenWord[] = []) {
    if (!connection) return;
    setBusy(true);
    setMessage('Syncing…');
    setFailure(undefined);
    setToConfirm([]);
    let result;
    try {
      result = await runSync(backup, connection.remote, {
        acceptedHiddenWords: accepted.map((w) => w.id),
      });
    } catch {
      setMessage('');
      setFailure(SYNC_FAILED);
      return;
    } finally {
      setBusy(false);
    }
    if (result.ok) {
      setLastSyncAt(result.value.syncedAt);
      setMessage(describeOutcome(result.value));
      return;
    }
    setMessage(describeSyncError(result.error));
    const error = result.error;
    if (error.kind === 'remote' && error.error.kind === 'signed-out') {
      setView({ kind: 'signed-out' });
    }
    if (error.kind === 'local' && error.error.kind === 'needs-confirmation') {
      setToConfirm(error.error.words);
    }
  }

  const failureAlert = failure !== undefined && (
    <p role="alert" className="rounded-lg border-2 border-pen bg-pen-soft p-3">
      {failure}
    </p>
  );

  return (
    <section aria-labelledby={titleId} className="flex flex-1 flex-col gap-4">
      <ScreenHeader title="Sync" titleId={titleId} onBack={onClose} />

      {view.kind === 'loading' && <p role="status">Loading…</p>}

      {view.kind === 'unavailable' && (
        <p role="alert">
          Sync could not start. Check your connection and open this screen again. Your data on this
          device is not affected.
        </p>
      )}

      {view.kind === 'signed-out' && connection && (
        <form
          className="flex flex-1 flex-col gap-3"
          onSubmit={(event) => void signIn(connection.account, event)}
        >
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            Sign in with your sync account to keep your words and reviews the same on all your
            devices. Your data stays on this device too, and the app still works offline.
          </p>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Email</span>
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
              className={INPUT}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">Password</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
              className={INPUT}
            />
          </label>
          <p aria-live="polite" className="min-h-6">
            {message}
          </p>
          {failureAlert}
          <button type="submit" disabled={busy} className={`mt-auto ${PRIMARY}`}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      )}

      {view.kind === 'signed-in' && connection && (
        <div className="flex flex-1 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm break-all">
              Signed in as <span className="font-medium">{view.email}</span>
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void signOut(connection.account)}
              className={SECONDARY}
            >
              Sign out
            </button>
          </div>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            Last synced on this device:{' '}
            {lastSyncAt === undefined ? 'never' : formatSyncTime(lastSyncAt, timeZone)}
          </p>
          <p aria-live="polite" className="min-h-6">
            {message}
          </p>
          {failureAlert}
          {toConfirm.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void sync(toConfirm)}
              className={SECONDARY}
            >
              Sync and hide {toConfirm.length === 1 ? 'this word' : 'these words'}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void sync()}
            className={`mt-auto ${PRIMARY}`}
          >
            {busy ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
      )}
    </section>
  );
}
