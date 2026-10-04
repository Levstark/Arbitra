/**
 * Runs once when the server starts. Refuses to boot a production server with
 * unsafe configuration (missing SESSION_SECRET / ENCRYPTION_KEY), so secrets
 * problems surface immediately instead of on the first sign-in.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertProductionSafety } = await import("@/lib/env");
  assertProductionSafety();
}
