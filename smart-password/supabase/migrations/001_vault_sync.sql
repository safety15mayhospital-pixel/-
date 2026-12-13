-- Smart Password: one encrypted vault snapshot per authenticated Supabase user.
-- The client encrypts the complete vault before upload. Never store plaintext credentials here.

create table if not exists public.vault_sync (
  user_id uuid primary key references auth.users(id) on delete cascade,
  envelope jsonb not null,
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint vault_sync_envelope_is_object check (jsonb_typeof(envelope) = 'object')
);

alter table public.vault_sync enable row level security;

revoke all on table public.vault_sync from anon, public;
grant select on table public.vault_sync to authenticated;
-- Writes must go through the revision-checked RPC; direct table writes bypass conflict checks.
revoke insert, update, delete on table public.vault_sync from authenticated;

drop policy if exists "Users can read their own encrypted vault" on public.vault_sync;
create policy "Users can read their own encrypted vault"
  on public.vault_sync for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own encrypted vault" on public.vault_sync;
create policy "Users can create their own encrypted vault"
  on public.vault_sync for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own encrypted vault" on public.vault_sync;
create policy "Users can update their own encrypted vault"
  on public.vault_sync for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own encrypted vault" on public.vault_sync;
create policy "Users can delete their own encrypted vault"
  on public.vault_sync for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_vault_sync_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  new.revision = old.revision + 1;
  return new;
end;
$$;

drop trigger if exists set_vault_sync_updated_at on public.vault_sync;
create trigger set_vault_sync_updated_at
before update on public.vault_sync
for each row execute function public.set_vault_sync_updated_at();

comment on table public.vault_sync is
  'End-to-end encrypted Smart Password vault snapshots. The server must never receive plaintext entries or the vault key.';
comment on column public.vault_sync.envelope is
  'Authenticated-encryption envelope only (version, KDF metadata, salt, nonce/iv, ciphertext). No plaintext credentials.';
