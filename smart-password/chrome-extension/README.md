# Smart Password — Chrome extension preview

## Install from the GitHub Actions artifact
1. Download the artifact named `smart-password-chrome-extension` from the latest successful workflow run.
2. Extract the downloaded artifact ZIP once.
3. Open `chrome://extensions` (or `brave://extensions` in Brave).
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the extracted folder that contains `manifest.json` directly.

The workflow uploads the extension folder directly. It no longer places a second ZIP file inside the GitHub artifact, so one extraction should be enough.

## Load from the repository
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select this `chrome-extension` folder.

The same Manifest V3 package is designed for Chromium browsers such as Chrome, Microsoft Edge, and Brave.

## Current preview scope
- Local encrypted vault stored in `chrome.storage.local`.
- AES-256-GCM encryption with an Argon2id-derived key (64 MiB, 3 iterations, 1 lane).
- Detects visible login forms on HTTP/HTTPS pages.
- Shows matching saved credentials for the current hostname. Android records now also support a website URL field, so the shared encrypted record schema can preserve host matching.
- Fills login fields only after the user presses **ملء**; it never submits the form.
- No passwords are sent to a server.

## Important compatibility and security notes
- This is an independent browser-local vault. It is **not yet synchronized with the Android app**.
- Android and Chrome now use the same Argon2id + AES-256-GCM envelope format; cross-device interoperability still requires a dedicated test on real devices.
- The Supabase SQL migration only creates the protected storage table; it does not by itself implement phone OTP sign-in or client synchronization.
- The extension asks for the master passphrase whenever the popup is opened; it does not persist the passphrase or decrypted vault in extension storage.
- Form detection is heuristic and cannot support every custom login page.
- Do not install this preview from an untrusted source or use it for irreplaceable credentials. Review and test before production release.
