# Netlify recovery — not yet deployed

The existing private project `wonderful-basbousa-848346` (site ID `34b0048a-2c2d-4f56-9fda-84880d915df6`) was created via Netlify Drop. Its root preview returns Netlify's 404, and Repository reads “Not linked”. It is not a valid Arbitra deployment. Leave it private; no destructive deletion is needed to replace its deployment through a repository build.

## Correct workflow

Connect a private Git repository containing the checked, secret-scanned Mac source. Preserve branch `milestone/live-market-research`. The repository root contains package.json and netlify.toml: `npm run build`, publish `.next`, Node 22. Netlify detects Next.js and runs its OpenNext adapter to package SSR, route handlers and authentication. Do not use static export, Netlify Drop, public/ as the publish directory, or an index.html catch-all rewrite. Do not disable the Next adapter. An ordinary Next build alone is not evidence that the Netlify adapter succeeded.

Official guidance: https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/ and https://docs.netlify.com/snippets/frameworks/nextjs-config-values/ .

## Environment — names only

Set variables through Netlify's environment settings, not Git. Use the production context; do not give preview branches production database credentials by default.

- Build + functions: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (public by design), AUTH_MODE=supabase, DATA_MODE=live, ALLOW_DEMO_DATA=false, APP_URL=https://wonderful-basbousa-848346.netlify.app .
- Functions: DATABASE_URL and the existing ENCRYPTION_KEY. Keep the encryption key consistent with stored encrypted credentials. The database must be hosted Postgres, never ephemeral PGlite.
- Build: NODE_ENV=production. Verify production runtime settings in the deployed function.
- Optional providers are not needed for basic research. Never bulk-upload the Mac .env.local. Exclude every OBSIDIAN_* variable and Mac certificate path. The local vault should be NOT CONFIGURED in the cloud; no tunnel or endpoint exposure.
- Scanner currently uses a fire-and-forget inline runner by default, which is unsuitable for Netlify functions. Durable scan execution requires the existing Inngest integration and authorised keys. Do not claim unattended jobs pass without this.

Supabase authentication must allow the exact HTTPS `/auth/callback` URL. Keep the local development callback if still used. No database migration, credential rotation or auth URL change has been performed by this recovery preparation.

## Release gate

Keep project visibility private while verifying. Confirm the deploy log includes the Next adapter and server functions. `/` should resolve through Next's `/dashboard` redirect to login when signed out, and to Command Center when signed in. Test root, refresh and direct links for dashboard/discover/product/seller/watchlist/listing; protected APIs; real Supabase reads; 390/393/430 phone layouts; client-bundle secret scan; and the same flows after stopping only the identified local Arbitra server. Preserve/restart that local process after the test. Local test passes do not count as cloud passes.

Current blocker: the Mac repository has no remote; GitHub owner and scoped Netlify repository-access approval are unresolved. No new source or credentials have been uploaded. No public launch is authorised for the broken Drop deployment.
