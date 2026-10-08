// Read-only schema audit plus a rollback-only ownership probe. Never prints credentials or rows.
import fs from "node:fs";
import crypto from "node:crypto";
import postgres from "postgres";
for (const file of [".env.local", ".env"]) if (fs.existsSync(file)) process.loadEnvFile(file);
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for the deployed-schema audit");
const db = postgres(process.env.DATABASE_URL, { prepare: false, max: 1, ssl: "require", connect_timeout: 15, onnotice: () => {} });
const issues = [];
try {
  const journal = JSON.parse(fs.readFileSync("drizzle/meta/_journal.json", "utf8"));
  const snapshot = JSON.parse(fs.readFileSync(`drizzle/meta/${String(journal.entries.at(-1).idx).padStart(4,"0")}_snapshot.json`, "utf8"));
  const columns = await db`select table_name,column_name from information_schema.columns where table_schema='public'`;
  const indexes = await db`select tablename,indexname from pg_indexes where schemaname='public'`;
  const tables = await db`select relname,relrowsecurity from pg_class join pg_namespace n on n.oid=relnamespace where n.nspname='public' and relkind='r'`;
  for (const table of Object.values(snapshot.tables)) {
    const actual = tables.find((t) => t.relname === table.name);
    if (!actual) issues.push(`Missing table: ${table.name}`);
    else if (!actual.relrowsecurity) issues.push(`RLS disabled: ${table.name}`);
    for (const c of Object.values(table.columns)) if (!columns.some((x) => x.table_name === table.name && x.column_name === c.name)) issues.push(`Missing column: ${table.name}.${c.name}`);
    for (const name of Object.keys(table.indexes)) if (!indexes.some((x) => x.tablename === table.name && x.indexname === name)) issues.push(`Missing index: ${name}`);
  }
  const applied = await db`select hash from drizzle.__drizzle_migrations`;
  for (const entry of journal.entries) {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(`drizzle/${entry.tag}.sql`)).digest("hex");
    if (!applied.some((r) => r.hash === hash)) issues.push(`Migration missing or changed since application: ${entry.tag}`);
  }
  const names = Object.values(snapshot.tables).map((t) => t.name);
  const grants = await db`select grantee,table_name,privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')`;
  for (const g of grants.filter((g) => names.includes(g.table_name))) if (g.grantee === "anon" || g.privilege_type !== "SELECT") issues.push(`Unexpected client grant: ${g.grantee}.${g.table_name}.${g.privilege_type}`);
  // Create disposable users and drafts inside a transaction that is always rolled back.
  const rollback = new Error("ROLLBACK_PROBE");
  let isolation = false;
  try {
    await db.begin(async (tx) => {
      const a = crypto.randomUUID(), b = crypto.randomUUID(), da = crypto.randomUUID(), dbId = crypto.randomUUID();
      await tx`insert into public.users(id,email,auth_provider) values(${a},${`schema-probe-${a}@example.invalid`},'local'),(${b},${`schema-probe-${b}@example.invalid`},'local')`;
      await tx`insert into public.listing_drafts(id,user_id,source,edit) values(${da},${a},'{}','{}'),(${dbId},${b},'{}','{}')`;
      await tx`insert into public.listing_draft_revisions(draft_id,user_id,revision,edit,status) values(${da},${a},1,'{}','draft'),(${dbId},${b},1,'{}','draft')`;
      for (const [user, own, other] of [[a,da,dbId],[b,dbId,da]]) {
        await tx`select set_config('request.jwt.claim.sub',${user},true)`;
        await tx.unsafe("SET LOCAL ROLE authenticated");
        const draft = await tx`select id from public.listing_drafts where id in (${own},${other})`;
        const history = await tx`select draft_id from public.listing_draft_revisions where draft_id in (${own},${other})`;
        if (draft.length !== 1 || draft[0].id !== own || history.length !== 1 || history[0].draft_id !== own) issues.push("Draft/revision RLS ownership probe failed");
        await tx.unsafe("SET LOCAL ROLE NONE");
      }
      isolation = true;
      throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  console.log(JSON.stringify({ tables: names.length, migrations: applied.length, columnsChecked: Object.values(snapshot.tables).reduce((n,t) => n + Object.keys(t.columns).length,0), draftOwnershipProbe: isolation, probeRolledBack: true, issues },null,2));
  if (issues.length) process.exitCode = 1;
} catch (e) { console.error(JSON.stringify({ event: "schema-audit-failed", code: e.code ?? "UNEXPECTED" })); process.exitCode = 1; }
finally { await db.end(); }
