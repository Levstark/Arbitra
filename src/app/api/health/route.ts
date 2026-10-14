import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, dbKind } from "@/lib/db/client";

/** GET /api/health — liveness + database connectivity (no secrets). */
export async function GET() {
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    return NextResponse.json({ ok: true, database: dbKind() });
  } catch (err) {
    // the driver's message can name hosts or users — log it, never return it
    console.error(JSON.stringify({ event: "health-db-failed", error: err instanceof Error ? err.name : "unknown" }));
    return NextResponse.json({ ok: false, error: "Database unavailable" }, { status: 503 });
  }
}
