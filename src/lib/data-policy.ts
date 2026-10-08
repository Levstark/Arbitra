import "server-only";
import { eq, sql, type SQLWrapper } from "drizzle-orm";
import { env } from "@/lib/env";

/** Fixtures require two explicit server switches. A saved account preference cannot enable them. */
export function demoEnvironment(): boolean {
  const e = env();
  return e.DATA_MODE === "demo" && e.ALLOW_DEMO_DATA;
}

/** Keep historical fixtures in storage, but exclude them from normal research and direct links. */
export function realEvidence(column: SQLWrapper) {
  return demoEnvironment() ? undefined : eq(column, false);
}

/** Saved narratives containing fixture evidence remain archived in normal operation. */
export function realNarrative(column: SQLWrapper) {
  return demoEnvironment() ? undefined : sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(${column}->'evidence', '[]'::jsonb)) AS ev WHERE ev->>'provenance' = 'DEMO')`;
}
