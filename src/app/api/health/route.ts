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
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Database unavailable" }, { status: 503 });
  }
}
