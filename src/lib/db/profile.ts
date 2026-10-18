import { createHash } from "node:crypto";
import type { Logger } from "drizzle-orm/logger";

/**
 * Opt-in query counts only (ARBITRA_DB_PROFILE=1). Logs a one-way hash of the statement shape and
 * the time it was issued, so a benchmark can count queries and repeated statements per request.
 * Never logs SQL, parameters, account ids or credentials.
 */
export function queryProfileLogger(): Logger | undefined {
  if (process.env.ARBITRA_DB_PROFILE !== "1") return undefined;
  return { logQuery(query: string) {
    const shape = createHash("sha256").update(query).digest("hex").slice(0, 16);
    console.info(JSON.stringify({ event: "db-query-profile", shape, at: Date.now() }));
  } };
}
