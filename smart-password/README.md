# Smart Password — Android encrypted-vault milestone

## Implemented in this milestone
- Android app written in Kotlin and Jetpack Compose.
- Local vault file stored in the app's no-backup private directory.
- Master-password key derivation with Argon2id (64 MiB memory, 3 iterations, 1 lane).
- AES-256-GCM authenticated encryption with a fresh 96-bit nonce for each save.
- Authenticated additional data binds ciphertext to the Smart Password vault format.
- Vault contents are serialized in memory and only the encrypted envelope is written to disk.
- Wrong master password / authentication failure is rejected.
- Lock action clears the active derived key and in-memory list from the UI.

## Build
- minSdk 26, compileSdk 35, JDK 17
- Build command: `gradle :android:app:assembleDebug`
- GitHub Actions workflow: `.github/workflows/smart-password-android.yml`

## Security limitations — not production-ready
- This is an early security milestone, not a completed or independently audited password manager.
- The password-to-key derivation currently uses Bouncy Castle Argon2id. Its memory cost and latency must be profiled on supported low-end devices before release.
- JVM/Android garbage collection means immutable strings and all transient copies cannot be guaranteed to be zeroized. The app clears mutable password/key buffers where practical.
- No biometric unlock, recovery key, password-change flow, encrypted sync/backend, phone OTP, browser extension, or autofill is implemented yet.
- No independent penetration test, formal cryptographic review, or device compatibility test has been completed.
- Do not use this milestone to store irreplaceable or high-value credentials until the remaining security work and testing are complete.

A successful CI build confirms compilation and packaging only; it is not a security certification.
