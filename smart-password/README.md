# Smart Password

Early-development Android preview and security-engineering workspace.

## Status
This is a UI prototype only. Vault entries are held in process memory and are not encrypted, persisted, or synchronized. Do not enter real credentials. The browser extension, backend, OTP login, autofill, and production key management are not implemented.

## Android
- Kotlin, Jetpack Compose, Material 3
- minSdk 26, compileSdk 35
- Build command: `gradle :android:app:assembleDebug`

The GitHub Actions workflow builds a debug APK and uploads it as an artifact. A successful build does not mean the app is production-secure.
