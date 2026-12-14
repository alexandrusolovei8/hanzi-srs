// Cloud sync settings, baked in at build time from the VITE_SUPABASE_* variables (CI takes them
// from the repository's Actions variables). Both are public by design: the publishable key only
// lets a browser talk to the project, and Row Level Security decides what each user may read.
// Without them the app has no sync and works exactly as before.

export interface SyncConfig {
  /** The project URL, e.g. https://abcd.supabase.co */
  readonly url: string;
  /** The publishable (or legacy anon) key. Never the secret / service_role key. */
  readonly publishableKey: string;
}

interface SyncEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

/** The sync settings, or undefined when they are missing or the URL is not https. */
export function readSyncConfig(env: SyncEnv = import.meta.env as SyncEnv): SyncConfig | undefined {
  const url = env.VITE_SUPABASE_URL?.trim() ?? '';
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';
  if (url === '' || publishableKey === '') return undefined;
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') return undefined;
  return { url: url.replace(/\/+$/, ''), publishableKey };
}
