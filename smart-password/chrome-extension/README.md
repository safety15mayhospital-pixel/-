# Smart Password — Chrome extension preview

## Load in Chrome
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select this `chrome-extension` folder.

The same Manifest V3 package is designed for Chromium browsers such as Chrome, Microsoft Edge, and Brave.

## Current preview scope
- Local encrypted vault stored in `chrome.storage.local`.
- AES-256-GCM encryption with a PBKDF2-HMAC-SHA-256 derived key (600,000 iterations).
- Detects visible login forms on HTTP/HTTPS pages.
- Shows matching saved credentials for the current hostname.
- Fills login fields only after the user presses **ملء**; it never submits the form.
- No passwords are sent to a server.

## Important compatibility and security notes
- This is an independent browser-local vault for the first extension preview. It is **not yet synchronized with the Android app**.
- Android currently uses Argon2id; this preview uses PBKDF2, so the two encrypted vault formats are not interchangeable.
- The extension asks for the master passphrase whenever the popup is opened; it does not persist the passphrase or decrypted vault in extension storage.
- Form detection is heuristic and cannot support every custom login page.
- Do not install this preview from an untrusted source or use it for irreplaceable credentials. Review and test before production release.
