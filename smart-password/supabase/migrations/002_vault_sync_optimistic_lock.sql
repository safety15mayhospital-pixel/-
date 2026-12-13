-- Optimistic-concurrency write API for encrypted vault snapshots.
-- A client must send the revision it last read. NULL means it expects no remote row.
create or replace function public.save_vault_sync(
  p_expected_revision bigint,
  p_envelope jsonb
)
returns table (
  envelope jsonb,
  revision bigint,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_revision bigint;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  if p_envelope is null or jsonb_typeof(p_envelope) <> 'object' then
    raise exception 'invalid_envelope' using errcode = '22023';
  end if;

  select s.revision
    into v_revision
    from public.vault_sync as s
   where s.user_id = v_user_id
   for update;

  if not found then
    if p_expected_revision is not null then
      raise exception 'vault_conflict' using errcode = '40001';
    end if;

    insert into public.vault_sync (user_id, envelope)
    values (v_user_id, p_envelope);
  else
    if p_expected_revision is null or p_expected_revision <> v_revision then
      raise exception 'vault_conflict' using errcode = '40001';
    end if;

    update public.vault_sync as s
       set envelope = p_envelope
     where s.user_id = v_user_id;
  end if;

  return query
    select s.envelope, s.revision, s.updated_at
      from public.vault_sync as s
     where s.user_id = v_user_id;
exception
  when unique_violation then
    raise exception 'vault_conflict' using errcode = '40001';
end;
$;

revoke all on function public.save_vault_sync(bigint, jsonb) from public, anon;
grant execute on function public.save_vault_sync(bigint, jsonb) to authenticated;

comment on function public.save_vault_sync(bigint, jsonb) is
  'Writes a client-encrypted vault snapshot only when the caller revision matches, preventing silent last-write-wins data loss.';
