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
  let marketProbe = false;
  let monitoringProbe = false;
  try {
    await db.begin(async (tx) => {
      const a = crypto.randomUUID(), b = crypto.randomUUID(), da = crypto.randomUUID(), dbId = crypto.randomUUID();
      await tx`insert into public.users(id,email,auth_provider) values(${a},${`schema-probe-${a}@example.invalid`},'local'),(${b},${`schema-probe-${b}@example.invalid`},'local')`;
      await tx`insert into public.listing_drafts(id,user_id,source,edit) values(${da},${a},'{}','{}'),(${dbId},${b},'{}','{}')`;
      await tx`insert into public.listing_draft_revisions(draft_id,user_id,revision,edit,status) values(${da},${a},1,'{}','draft'),(${dbId},${b},1,'{}','draft')`;
      // market history (eBay results the user captured): one capture → snapshot → observation per user
      const snap = {};
      const monitoring = {};
      for (const u of [a, b]) {
        const cap = crypto.randomUUID(), sn = crypto.randomUUID();
        await tx`insert into public.companion_captures(id,user_id,capture_id,dedupe_key,source_url,source_domain,adapter,adapter_version,page_type,capture_method,provenance_category,captured_at,payload,confidence) values(${cap},${u},${crypto.randomUUID()},'probe','https://www.ebay.co.uk/sch/i.html','ebay.co.uk','ebay_search',1,'search_results','page_adapter','DIRECTLY_OBSERVED',now(),'{}',1)`;
        await tx`insert into public.market_snapshots(id,user_id,capture_row_id,kind,rows_on_page,source_url,observed_at,provenance) values(${sn},${u},${cap},'sold',1,'https://www.ebay.co.uk/sch/i.html',now(),'{}')`;
        await tx`insert into public.market_observations(user_id,snapshot_id,title,status,match_class,match_score,observed_at) values(${u},${sn},'probe row','sold','NONE',0,now())`;
        snap[u] = sn;
        const product = crypto.randomUUID(), observation = crypto.randomUUID();
        await tx`insert into public.products(id,user_id,title,source_marketplace,source_product_id,source_url,data_source,is_demo) values(${product},${u},'monitoring probe','AMAZON_UK','B0MONITOR1','https://example.invalid/probe','user',false)`;
        await tx`insert into public.product_observations(id,user_id,product_id,observed_at,is_demo,data_source,sales_evidence,monitoring) values(${observation},${u},${product},now(),false,'user','none','{"version":1}')`;
        monitoring[u] = observation;
      }
      for (const [user, own, other] of [[a,da,dbId],[b,dbId,da]]) {
        await tx`select set_config('request.jwt.claim.sub',${user},true)`;
        await tx.unsafe("SET LOCAL ROLE authenticated");
        const draft = await tx`select id from public.listing_drafts where id in (${own},${other})`;
        const history = await tx`select draft_id from public.listing_draft_revisions where draft_id in (${own},${other})`;
        if (draft.length !== 1 || draft[0].id !== own || history.length !== 1 || history[0].draft_id !== own) issues.push("Draft/revision RLS ownership probe failed");
        const ms = await tx`select id from public.market_snapshots where id in (${snap[a]},${snap[b]})`;
        const mo = await tx`select snapshot_id from public.market_observations where snapshot_id in (${snap[a]},${snap[b]})`;
        if (ms.length !== 1 || ms[0].id !== snap[user] || mo.length !== 1 || mo[0].snapshot_id !== snap[user]) issues.push("Market history RLS ownership probe failed");
        const observations = await tx`select id,monitoring from public.product_observations where id in (${monitoring[a]},${monitoring[b]})`;
        if (observations.length !== 1 || observations[0].id !== monitoring[user] || observations[0].monitoring?.version !== 1) issues.push("Monitoring RLS ownership probe failed");
        let blocked = false;
        try { await tx.savepoint(async (sp) => { await sp`insert into public.market_snapshots(user_id,capture_row_id,kind,rows_on_page,source_url,observed_at,provenance) select user_id,capture_row_id,kind,rows_on_page,source_url,observed_at,provenance from public.market_snapshots where id=${snap[user]}`; }); } catch { blocked = true; }
        if (!blocked) issues.push("Client role can write market history");
        await tx.unsafe("SET LOCAL ROLE NONE");
      }
      marketProbe = true;
      monitoringProbe = true;
      isolation = true;
      throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  console.log(JSON.stringify({ tables: names.length, migrations: applied.length, columnsChecked: Object.values(snapshot.tables).reduce((n,t) => n + Object.keys(t.columns).length,0), draftOwnershipProbe: isolation, marketOwnershipProbe: marketProbe, monitoringOwnershipProbe: monitoringProbe, probeRolledBack: true, issues },null,2));
  if (issues.length) process.exitCode = 1;
} catch (e) { console.error(JSON.stringify({ event: "schema-audit-failed", code: e.code ?? "UNEXPECTED" })); process.exitCode = 1; }
finally { await db.end(); }
