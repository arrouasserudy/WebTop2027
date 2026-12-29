# WebTop2027

A personal, read-only Android app (Expo, TypeScript) for SmartSchool Webtop.

**Status: step 1, connection test.** `App.tsx` is a temporary screen that proves the login and the data calls work.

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
- A recorder notes which API paths the website uses: field names and types only, never values, and nothing from login calls.

## Privacy rules for this repo

- Never commit real replies, names, ids or tokens. Tests use made-up data.
- Never log reply contents.
- Android backup is off (`allowBackup: false`).
