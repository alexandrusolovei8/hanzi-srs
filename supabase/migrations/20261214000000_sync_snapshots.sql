-- Cloud sync (SPEC §5 "Cloud sync"): one copy of the user data per account, as the backup JSON.
-- Devices merge it locally with the same rules as "Merge backup" and replace it only if it is
-- still at the version they pulled (compare-and-swap on `version`).
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.

create table if not exists public.sync_snapshots (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  version bigint not null check (version > 0),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Row Level Security: each signed-in user reads and writes only their own row. Without a policy,
-- nobody (not even signed-in users) can touch the table through the API.
alter table public.sync_snapshots enable row level security;

drop policy if exists "own snapshot: read" on public.sync_snapshots;
create policy "own snapshot: read" on public.sync_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "own snapshot: create" on public.sync_snapshots;
create policy "own snapshot: create" on public.sync_snapshots
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "own snapshot: replace" on public.sync_snapshots;
create policy "own snapshot: replace" on public.sync_snapshots
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- No delete policy: the app never deletes the server copy.

-- Anonymous visitors get nothing; signed-in users get only what the policies above allow.
revoke all on public.sync_snapshots from anon;
grant select, insert, update on public.sync_snapshots to authenticated;

create or replace function public.sync_snapshots_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists sync_snapshots_touch on public.sync_snapshots;
create trigger sync_snapshots_touch
  before update on public.sync_snapshots
  for each row execute function public.sync_snapshots_touch();
