# Cloud deployment readiness — 20 October 2026

Status: **prepared, not deployed**. A passing preflight is not production certification. Hosting account/provider selection is pending. Do not create the stable tag based on this checklist.

## Hosting constraints

Run as a Node web service, not a static export. Build with `npm ci` and `npm run build`; start with `npm start -- --hostname 0.0.0.0 --port "$PORT"` using the port supplied by the host. Use a supported Node release satisfying package.json. Set public Supabase variables before building because Next inlines them. Keep all other credentials server-only.

Vercel Hobby is restricted to non-commercial personal use: https://vercel.com/docs/plans/hobby . It must not be assumed suitable for this commerce application. Render's free web services sleep after 15 idle minutes and use ephemeral storage: https://render.com/docs/free . These limits make unattended inline jobs and local PGlite unsuitable there; a free-tier demo is not proof of production reliability. Recheck provider terms, capacity and pricing when choosing the actual account. No hosting account was created and no charge was authorised.

## Configuration and data

1. Back up the existing database and confirm recovery procedures. Preserve the current ENCRYPTION_KEY if accessing its encrypted provider credentials; never generate a replacement casually.
2. Configure persistent hosted Postgres via DATABASE_URL. Never deploy `.data`, `.env.local`, transfer archives or browser-test artifacts. Do not rely on local PGlite on an ephemeral filesystem.
3. Set NODE_ENV=production, DATA_MODE=live, ALLOW_DEMO_DATA=false, the public HTTPS APP_URL origin, and the server-only ENCRYPTION_KEY. Configure Supabase auth with AUTH_MODE=supabase plus its public URL/publishable key. Alternatively local auth needs a stable SESSION_SECRET. Keep TLS verification on.
4. Set Supabase Site URL and the exact HTTPS `/auth/callback` redirect allowlist. Verify sign-in, email callback, refresh and logout from the deployed origin.
5. In the target environment run `node scripts/cloud-preflight.mjs`. It reads the environment and prints only fixed readiness findings, never values; it neither contacts providers nor modifies the database. It intentionally does not load the Mac's `.env.local`.
6. Review then apply existing migrations through the normal migration command. Run the schema/RLS audit against the intended database and exercise two-account isolation before opening the service to users.
7. Leave marketplace keys optional. Do not enable or simulate eBay writes. Omit Mac-only OBSIDIAN_* settings from the cloud: cloud localhost cannot reach the user's local vault. The Browser Companion is unchanged and is not declared cloud-compatible by this milestone.
8. Inline jobs require a running process. Use the existing authorised Inngest runner with its event/signing keys for durable supported scan jobs where needed. This does not implement the future watchers milestone or guarantee free hosting stays awake.

## Deployed acceptance gate

Use the real HTTPS URL to verify login/logout/callback, existing product and listing persistence across a restart, Action Queue and Orders, provider-failure handling, no-demo mode, separate accounts/RLS, secret scan of the actual built assets, desktop/mobile/a11y flows, PWA registration and offline notice, reconnect, and home-screen installation on real iOS/Android devices. Verify that the service-worker cache contains only `/offline.html`; account data must never be present. Record host limits, backups, measured startup/request latency, and job interruption behavior. Do not claim cloud access complete before these pass.
