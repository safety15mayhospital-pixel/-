-- Apply this migration to existing Supabase projects as well as fresh installs.
-- Clients may read only their own encrypted snapshot; all writes must use the
-- revision-checked save_vault_sync RPC.

revoke all on table public.vault_sync from public, anon;
grant select on table public.vault_sync to authenticated;
revoke insert, update, delete on table public.vault_sync from authenticated;

-- Ensure the RPC can perform its controlled write after direct table writes
-- have been revoked. The function itself verifies auth.uid() and scopes every
-- read/write to that authenticated user.
alter function public.save_vault_sync(bigint, jsonb) security definer;
alter function public.save_vault_sync(bigint, jsonb) set search_path = '';

revoke all on function public.save_vault_sync(bigint, jsonb) from public, anon;
grant execute on function public.save_vault_sync(bigint, jsonb) to authenticated;
