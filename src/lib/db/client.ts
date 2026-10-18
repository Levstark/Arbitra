import "server-only";
import path from "node:path";
import fs from "node:fs";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { env } from "@/lib/env";
import * as schema from "./schema";
import { queryProfileLogger } from "./profile";

/**
 * Database client.
 *
 *  - DATABASE_URL set  → PostgreSQL via postgres.js (Supabase in production).
 *                        Run `npm run db:migrate` to apply migrations.
 *  - DATABASE_URL unset → embedded PostgreSQL (PGlite) stored in .data/pglite.
 *                        Migrations are applied automatically on first use, so
 *                        the app runs locally with zero setup.
 *
 * Both speak the same Postgres dialect and use the same migration files.
 */

export type Db = PostgresJsDatabase<typeof schema>;

type GlobalDb = { db?: Db; ready?: Promise<Db>; kind?: "postgres" | "pglite" };
const g = globalThis as unknown as { __arbitraDb?: GlobalDb };
g.__arbitraDb ??= {};
const state = g.__arbitraDb;

export function migrationsFolder(): string {
  return path.join(process.cwd(), "drizzle");
}

async function createPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  // prepare:false keeps us compatible with Supabase's transaction pooler (port 6543).
  // Encrypt the connection to any non-local host unless the URL sets its own sslmode.
  const host = new URL(url).hostname;
  const local = ["localhost", "127.0.0.1", "::1"].includes(host);
  const ssl = /[?&]sslmode=/.test(url) || local ? undefined : ("require" as const);
  // A page issues its independent reads together (up to ~12 at once); a pool of 10 serves them in one
  // round trip instead of three. Connections stay open for a minute so a reader returning to the app
  // doesn't pay a fresh TLS handshake (~0.4s to Supabase) on every page.
  const max = Math.min(Math.max(Number(process.env.DB_POOL_MAX ?? 10) || 10, 1), 30);
  const client = postgres(url, { prepare: false, max, idle_timeout: 60, connect_timeout: 15, ...(ssl ? { ssl } : {}) });
  state.kind = "postgres";
  return drizzle(client, { schema, logger: queryProfileLogger() });
}

async function createPglite(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dataDir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), dir);
  fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema, logger: queryProfileLogger() });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  state.kind = "pglite";
  return db as unknown as Db;
}

export async function getDb(): Promise<Db> {
  if (state.db) return state.db;
  if (!state.ready) {
    const e = env();
    state.ready = (e.DATABASE_URL ? createPostgres(e.DATABASE_URL) : createPglite(e.PGLITE_DATA_DIR))
      .then((db) => {
        state.db = db;
        return db;
      })
      .catch((err) => {
        state.ready = undefined;
        throw err;
      });
  }
  return state.ready;
}

export function dbKind(): "postgres" | "pglite" | undefined {
  return state.kind;
}

export { schema };
