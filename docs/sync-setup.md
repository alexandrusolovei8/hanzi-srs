# Cloud sync setup (Supabase)

How to switch on cloud sync for your own copy of the app. Design and rules: SPEC §5 "Cloud sync".
Nothing secret goes into the repository: the two values the app needs are public by design.

## 1. Create the project

1. Sign up at <https://supabase.com> and create a **new project** just for this app (region: the one closest to
   you, e.g. Frankfurt `eu-central-1`). Keep the database password to yourself; the app does not need it.
2. **SQL Editor → New query**: paste the contents of
   [`supabase/migrations/20261214000000_sync_snapshots.sql`](../supabase/migrations/20261214000000_sync_snapshots.sql)
   and **Run**. It creates the `sync_snapshots` table with Row Level Security.

## 2. Create your user and close sign-ups

1. **Authentication → Users → Add user → Create new user**: your email and a strong password, with
   **Auto Confirm User** ticked.
2. **Authentication → Sign In / Providers**: turn off **Allow new users to sign up**. Only the users you create can
   sign in, so nobody else can use your project.

## 3. Give the build the two public values

In **Project Settings → API keys / Data API** copy:

- the **Project URL** (`https://<ref>.supabase.co`)
- the **publishable key** (`sb_publishable_…`; the legacy `anon` key also works)

Never use the **secret** / `service_role` key in the app: it bypasses Row Level Security.

In GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**:

| Name                       | Value               |
| -------------------------- | ------------------- |
| `SUPABASE_URL`             | the Project URL     |
| `SUPABASE_PUBLISHABLE_KEY` | the publishable key |

The next deploy shows a **Sync** button on the home screen. For local development put the same values in
`.env.local` (git-ignored) as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

## 4. First sync

1. On the device with the most data (the iPhone), **export a backup first** (Backup → Export).
2. Open **Sync**, sign in, **Sync now**: this uploads the device data.
3. On every other device: sign in, **Sync now**. From then on, tap **Sync now** when you start and when you finish
   studying on a device.

Never delete the Home Screen app to "start fresh": its data lives only in that app until it has been synced or
exported.

## Free plan notes

A free project is paused after a week without any request. Your data is kept; resume it from the dashboard and
sync again.
