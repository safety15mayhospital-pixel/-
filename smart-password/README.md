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
- Android now includes a manual Supabase phone-OTP sign-in and encrypted snapshot sync client. It requires the project's HTTPS URL, publishable/anon key, configured SMS provider, and both SQL migrations applied. Browser-extension sync is not implemented yet.
- Never send the master password, derived vault key, recovery key, or plaintext entries to Supabase.

## Build and CI
- Android: minSdk 26, compileSdk 35, JDK 17.
- Build command: `gradle :android:app:assembleDebug`.
- Browser extension: `npm install && npm run build` inside `chrome-extension`.
- GitHub Actions validates scripts, builds the Argon2id bundle, runs browser crypto regression tests, and packages the extension and Android debug APK.

## Not production-ready
- CI passing confirms compilation, packaging, and the tests included in the workflow; it is not a security certification.
- Android and Chrome now serialize the same entry fields, including website URL. Cross-client opening of the same vault still needs a dedicated interoperability test using a fixed Argon2id test vector and real devices.
- Argon2id memory cost and latency must be profiled on supported low-end Android devices and desktop browsers.
- Android sync sessions are currently held in memory and end when the vault is locked; persistent refresh-token storage is not implemented. The browser extension does not yet sync to Supabase.
- No independent cryptographic review, penetration test, or release signing process has been completed.
- Supabase phone OTP and revision-checked encrypted sync are implemented in the Android preview; real-provider testing, browser sync, refresh-token lifecycle, backup/export UX, and account recovery remain future work.
- Do not store irreplaceable or high-value credentials in this preview before the remaining security work and testing are complete.
