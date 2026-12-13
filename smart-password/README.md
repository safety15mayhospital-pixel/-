# Smart Password — Android Preview

This upload contains the Android UI preview source and its GitHub Actions build workflow.

## Build
- Kotlin + Jetpack Compose + Material 3
- minSdk 26, compileSdk 35
- Build command: `gradle :android:app:assembleDebug`

## Important security status
This is a preview only, not a usable password manager. The vault is in-memory and not encrypted or persisted. Do not enter real passwords or other secrets. OTP phone login, secure key derivation and storage integration, sync/backend, browser extension, and autofill are not part of this uploaded preview source.

The Android debug APK build succeeded in GitHub Actions. A successful build does not constitute security testing or production readiness.
