# WebTop2027

A personal, read-only Android app (Expo, TypeScript) for SmartSchool Webtop.

Shows homework and discipline events per child, in Hebrew, from saved data first and then refreshed.

**Not yet proven against the real site.** Endpoints and field names come from unofficial projects.
Use the menu's "אתר סמארטסקול ובדיקת חיבור" to test the connection and copy a report without personal data.
Vacations are not connected: no source is known yet.

## Run it

```bash
npm install
npm start
```

Scan the QR code with Expo Go on a phone that is on the same Wi-Fi.

## Check it

```bash
npm test
npm run typecheck
```

## How it works

- SmartSchool's own login page opens in a WebView. The app never sees the password.
- Requests run inside that page with its own session cookie (`src/webtop/pageScript.ts`).
- `src/webtop/bridge.ts` lists every call the app can make. All are read-only.
- `src/state/` holds saved data, refresh logic and new/done marks. `src/ui/` holds the screens.
- A recorder notes which API paths the website uses: field names and types only, never values, and nothing from login calls.

## Privacy rules for this repo

- Never commit real replies, names, ids or tokens. Tests use made-up data.
- Never log reply contents.
- App data is kept out of Google backup and phone-to-phone transfer (`plugins/withNoBackup.js`).

## Build an installable app

Needs Java 17 and the Android SDK (platform 37.0, build-tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1).

```bash
npx expo prebuild -p android
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Sign every version with the same key, or Android will refuse to update the installed app.
Pass the key with Gradle's `android.injected.signing.*` properties. Never commit it.
