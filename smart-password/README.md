# Smart Password

## Current implementation

### Android
- Kotlin and Jetpack Compose application.
- Local vault stored in the app's private no-backup directory. Each entry stores title, website URL, username, and password; old entries without a URL remain readable.
- Argon2id v1.3 key derivation: 64 MiB memory, 3 iterations, 1 lane, 32-byte output.
- AES-256-GCM with a fresh 96-bit nonce and authenticated additional data `SmartPasswordVault|v1`.
- Biometric key wrapping through Android Keystore, recovery-key wrapping, master-password change, and explicit lock.
- Mutable password/key buffers are cleared where practical. JVM strings and garbage-collected copies cannot be guaranteed to be zeroized.

### Chrome / Brave extension
- Manifest V3 extension with local encrypted vault storage.
- Uses `hash-wasm` Argon2id with the same parameters and raw salt bytes as Android.
- Uses AES-256-GCM with the same 96-bit nonce format and AAD string as Android.
- Browser crypto bundle is built locally by CI; it does not load code from a remote CDN.
- Existing browser-only PBKDF2 envelopes are decrypted and re-encrypted with Argon2id on the next successful unlock. The old stored envelope is replaced only after the new encrypted envelope is ready.
- Manual form filling requires the user's click; the extension does not submit login forms automatically.

## Shared vault envelope
Both clients use this JSON shape:
- `version`: 1
- `kdf`: `Argon2id`
- `salt`: Base64-encoded 16 random bytes
- `nonce`: Base64-encoded 12 random bytes
- `ciphertext`: Base64-encoded AES-256-GCM ciphertext including the authentication tag

The Argon2id input password is UTF-8 encoded. The AES-GCM AAD is the UTF-8 byte sequence for `SmartPasswordVault|v1`. Do not change these parameters, field names, or AAD without a versioned migration.

## Supabase status
- The SQL migration creates a per-user encrypted-vault snapshot table and row-level security policies.
- Android and Chrome/Brave now include manual Supabase phone-OTP sign-in and revision-checked encrypted snapshot sync. Both require the project's HTTPS URL, publishable/anon key, configured SMS provider, and all four SQL migrations applied.
- Never send the master password, derived vault key, recovery key, or plaintext entries to Supabase.

## Build and CI
- Android: minSdk 26, compileSdk 35, JDK 17.
- Build command: `gradle :android:app:assembleDebug`.
- Browser extension: `npm install && npm run build` inside `chrome-extension`.
- GitHub Actions validates scripts, builds the Argon2id bundle, runs browser crypto regression tests, and packages the extension and Android debug APK.


## Enable phone login and cloud sync

1. In the Supabase Dashboard, open **SQL Editor** and run `supabase/migrations/001_vault_sync.sql`, then `002_vault_sync_optimistic_lock.sql`, then `003_vault_envelope_schema_guard.sql`, and finally `004_lock_down_direct_vault_writes.sql`.
2. Under **Authentication → Providers**, enable **Phone** and configure a supported SMS provider. Supabase does not send SMS until this provider is configured.
3. Under **Project Settings → API**, copy the **Project URL** and the public **publishable/anon key**. Never use or paste the `service_role` key into either client.
4. In Android or the Chrome/Brave extension, paste the public key. The project URL is prefilled for the existing Supabase project.
5. Enter the phone number in international format, e.g. `+2010xxxxxxxx`, request the SMS code, and verify it.
6. Unlock the same vault on both clients with the same master passphrase. Start sync. If a cloud copy exists, explicitly choose whether to download it or replace it with the current device's encrypted snapshot.

Migration 004 also removes direct table-write permissions for projects that had already applied an earlier migration version. The cloud database receives only the Argon2id/AES-256-GCM envelope. A revision-checked SQL RPC prevents silent overwrite when another device changes the cloud snapshot between reading and saving. Android keeps the access session only in memory until the vault is locked; Chrome keeps it in `chrome.storage.session` until the browser session ends.

## Not production-ready
- CI passing confirms compilation, packaging, and the tests included in the workflow; it is not a security certification.
- Android and Chrome now serialize the same entry fields, including website URL. A shared Argon2id v1.3 known-answer test passes in both implementations; opening the same complete encrypted snapshot across physical devices still needs a final hands-on interoperability test.
- Argon2id memory cost and latency must be profiled on supported low-end Android devices and desktop browsers.
- Android sync sessions are currently held in memory and end when the vault is locked; persistent refresh-token storage is not implemented. Chrome keeps its access session in `chrome.storage.session` until the browser session ends.
- No independent cryptographic review, penetration test, or release signing process has been completed.
- Supabase phone OTP and revision-checked encrypted sync are implemented in both preview clients; real-provider testing, refresh-token lifecycle, backup/export UX, and account recovery remain future work.
- Do not store irreplaceable or high-value credentials in this preview before the remaining security work and testing are complete.
