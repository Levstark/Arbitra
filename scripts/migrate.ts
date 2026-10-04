/**
 * Apply database migrations.
 *   npm run db:migrate
 * Uses DATABASE_URL (PostgreSQL / Supabase) when set; otherwise migrates the
 * local embedded database in PGLITE_DATA_DIR (the app also does this itself on start).
 */
import fs from "node:fs";
import path from "node:path";

for (const file of [".env.local", ".env"]) {
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

const migrationsFolder = path.join(process.cwd(), "drizzle");

async function main() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const host = new URL(url).hostname;
    const local = ["localhost", "127.0.0.1", "::1"].includes(host);
    const ssl = /[?&]sslmode=/.test(url) || local ? undefined : ("require" as const);
    const client = postgres(url, { prepare: false, max: 1, connect_timeout: 15, onnotice: () => {}, ...(ssl ? { ssl } : {}) });
    console.log("Applying migrations to PostgreSQL…");
    await migrate(drizzle(client), { migrationsFolder });
    await client.end();
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const dir = path.resolve(process.env.PGLITE_DATA_DIR ?? "./.data/pglite");
    fs.mkdirSync(dir, { recursive: true });
    console.log(`Applying migrations to local database at ${dir}…`);
    const client = new PGlite(dir);
    await migrate(drizzle(client), { migrationsFolder });
    await client.close();
  }
  console.log("Migrations applied.");
}

main().catch((err) => {
  console.error("Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
