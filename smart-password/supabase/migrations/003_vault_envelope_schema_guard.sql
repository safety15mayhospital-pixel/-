-- Restrict cloud rows to the exact encrypted-envelope shape.
-- This prevents accidental storage of plaintext fields alongside the ciphertext.
alter table public.vault_sync
  add constraint vault_sync_envelope_is_argon2id
  check (
    case
      when jsonb_typeof(envelope) = 'object' then
        jsonb_object_length(envelope) = 5
        and envelope ?& array['version', 'kdf', 'salt', 'nonce', 'ciphertext']
        and jsonb_typeof(envelope->'version') = 'number'
        and envelope->>'version' = '1'
        and jsonb_typeof(envelope->'kdf') = 'string'
        and envelope->>'kdf' = 'Argon2id'
        and jsonb_typeof(envelope->'salt') = 'string'
        and jsonb_typeof(envelope->'nonce') = 'string'
        and jsonb_typeof(envelope->'ciphertext') = 'string'
      else false
    end
  );

alter table public.vault_sync
  add constraint vault_sync_envelope_size_limit
  check (octet_length(envelope::text) <= 12582912);

comment on constraint vault_sync_envelope_is_argon2id on public.vault_sync is
  'Only the five-field Argon2id/AES-GCM encrypted envelope is accepted; no plaintext entry fields.';
