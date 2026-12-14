// The Supabase side of cloud sync: sign-in (email + password) and the one-row-per-user table
// `sync_snapshots` (supabase/migrations). Loaded lazily with the Sync screen, so supabase-js never
// weighs on the first load. Errors are mapped to the RemoteError the round trip understands.
import { createClient } from '@supabase/supabase-js';
import { err, ok, type Result } from '../domain/result.ts';
import type { RemoteCopy, RemoteError, SyncRemote } from '../features/sync/runSync.ts';
import type { SyncConfig } from './syncConfig.ts';

export const SNAPSHOT_TABLE = 'sync_snapshots';

/** The signed-in account on this device (its session is kept in this app's localStorage). */
export interface SyncAccount {
  /** The email of the signed-in user, or undefined when signed out. */
  email(): Promise<string | undefined>;
  /** Signs in; the error is a user-facing sentence. */
  signIn(email: string, password: string): Promise<Result<string, string>>;
  signOut(): Promise<void>;
}

export interface SyncConnection {
  readonly account: SyncAccount;
  readonly remote: SyncRemote;
}

export interface SupabaseSyncOptions {
  /** For tests: the HTTP client and the session storage. */
  readonly fetch?: typeof fetch;
  readonly storage?: Storage;
  readonly isOnline?: () => boolean;
}

interface ApiError {
  readonly message: string;
  readonly code?: string | undefined;
  readonly status?: number | undefined;
}

const UNIQUE_VIOLATION = '23505';
/** PostgREST: the access token is missing, invalid or expired. */
const JWT_ERRORS = new Set(['PGRST301', 'PGRST302', 'PGRST303']);

export function createSupabaseSync(
  config: SyncConfig,
  options: SupabaseSyncOptions = {},
): SyncConnection {
  const isOnline = options.isOnline ?? (() => navigator.onLine);
  const client = createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Password sign-in only: no tokens arrive in the URL.
      detectSessionInUrl: false,
      ...(options.storage ? { storage: options.storage } : {}),
    },
    ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
  });

  function remoteError(error: ApiError): RemoteError {
    if (!isOnline()) return { kind: 'offline' };
    if (error.status === 401 || (error.code !== undefined && JWT_ERRORS.has(error.code))) {
      return { kind: 'signed-out' };
    }
    return { kind: 'server', message: error.message };
  }

  /** The signed-in user's id; refreshes an expired access token first. */
  async function userId(): Promise<Result<string, RemoteError>> {
    const { data, error } = await client.auth.getSession();
    if (error) return err(remoteError(error));
    const id = data.session?.user.id;
    return id === undefined ? err({ kind: 'signed-out' }) : ok(id);
  }

  const account: SyncAccount = {
    async email() {
      const { data } = await client.auth.getSession();
      return data.session?.user.email;
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        if (!isOnline()) return err('You are offline. Connect to the internet and try again.');
        if (error.code === 'invalid_credentials') return err('Wrong email or password.');
        if (error.code === 'email_not_confirmed') {
          return err('Confirm your email first (open the link Supabase sent you).');
        }
        return err(`Could not sign in: ${error.message}`);
      }
      return ok(data.user.email ?? email.trim());
    },
    async signOut() {
      // Only this device: other devices stay signed in.
      await client.auth.signOut({ scope: 'local' });
    },
  };

  const remote: SyncRemote = {
    async pull() {
      const user = await userId();
      if (!user.ok) return user;
      try {
        const { data, error } = await client
          .from(SNAPSHOT_TABLE)
          .select('version, data')
          .eq('user_id', user.value)
          .maybeSingle<RemoteCopy>();
        if (error) return err(remoteError(error));
        if (data === null) return ok(undefined);
        if (typeof data.version !== 'number' || !Number.isSafeInteger(data.version)) {
          return err({ kind: 'server', message: 'The server copy has no valid version.' });
        }
        return ok({ data: data.data, version: data.version });
      } catch (e) {
        return err(remoteError({ message: String(e) }));
      }
    },

    async push(data, basedOn) {
      const user = await userId();
      if (!user.ok) return user;
      try {
        if (basedOn === 0) {
          const { error } = await client
            .from(SNAPSHOT_TABLE)
            .insert({ user_id: user.value, version: 1, data });
          if (error?.code === UNIQUE_VIOLATION) return ok('conflict');
          return error ? err(remoteError(error)) : ok('saved');
        }
        const { data: rows, error } = await client
          .from(SNAPSHOT_TABLE)
          .update({ version: basedOn + 1, data })
          .eq('user_id', user.value)
          .eq('version', basedOn)
          .select('version');
        if (error) return err(remoteError(error));
        return rows.length === 0 ? ok('conflict') : ok('saved');
      } catch (e) {
        return err(remoteError({ message: String(e) }));
      }
    },
  };

  return { account, remote };
}
