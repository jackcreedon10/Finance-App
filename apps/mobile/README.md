# Mobile (Expo, iPhone first)

Expo SDK 58 with Expo Router. Tabs: Home, Ask, Settings. Reuses `packages/core`, `packages/copy`
and `packages/ui-tokens`, and the same Supabase tables, SQL functions and Edge Functions as web.

## Run it in the iOS simulator

```bash
cd apps/mobile
npx expo start --ios --go
```

This opens the app in Expo Go on an iPhone simulator. Expo needs a `pnpm` on your PATH; if you
only have corepack, run `corepack enable` once or add a small `pnpm` shim that calls `corepack pnpm`.

`apps/mobile/.env.local` (git-ignored) holds browser-safe values only:

- `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_KEY` (publishable key)
- `EXPO_PUBLIC_DEMO_EMAIL`, `EXPO_PUBLIC_DEMO_PASSWORD` (optional, testing only)

## Testing with fake bank data

- **Use demo account** on the sign-in screen signs in to the demo user. It only appears in
  development builds (`__DEV__`), never in the App Store build.
- **Settings > Add test bank accounts** calls `plaid-sandbox-seed`, which links Plaid Sandbox
  test banks without opening Plaid. The function refuses unless `PLAID_ENV=sandbox`.
- **Link an account** runs the real flow: consent, then Plaid Hosted Link in the in-app browser.
  In Sandbox, pick any bank and sign in with `user_good` / `pass_good`.

## Security

- The session is stored in the iOS Keychain (`src/lib/secure-storage.ts`).
- The phone never sees a Plaid public token or access token. Hosted Link results are read on the
  server with `/link/token/get`, and the link token must match the hash saved with the user's consent.
- The AI chat is read-only and answers from the user's data through server-side tools.
