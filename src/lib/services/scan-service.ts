import "server-only";
import { getProductDecisions } from "./analyst/product-case-service";
import { realEvidence } from "@/lib/data-policy";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db/client";
import { AppError, toAppError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/security/crypto";
import { recordUsage } from "@/lib/security/rate-limit";
import { CompositeSalesProvider } from "@/lib/providers/salesProvider";
import { analyseForUser, enforceAnalysisQuota } from "./analysis-service";
import { evaluateListing, opportunityCard, postfilter, prefilter, type ScanFilters } from "./opportunity-service";
import { getUserContext, providersFor } from "./settings-service";

/**
 * Background product scans.
 *
 *   SCAN CREATED → FETCH SOURCE PRODUCTS / LISTINGS → (per item) SEARCH MARKETPLACE
 *   → MATCH → FETCH COMPETITION → FETCH SALES → CALCULATE → SAVE → SCAN COMPLETE
 *
 * Work is split into prepare / processItem / finish so it can run inline in the
 * Node process (local dev) or as durable Inngest steps (production). Progress is
 * written to the database after every item, so the user can leave and come back.
 */

export type ScanType = "asin_list" | "seller" | "discover";

export interface ScanParams {
  type: ScanType;
  urls?: string[];
  seller?: string;
  keyword?: string | null;
  categoryId?: string | null;
  maxListings?: number;
  filters?: ScanFilters;
  workItems?: string[];
  skipped?: Record<string, number>;
  /** Listings already covered as competitors of an earlier result (avoids duplicate cards). */
  covered?: string[];
}

const STALE_MS = 3 * 60_000;

function normaliseForHash(p: ScanParams) {
  return JSON.stringify({
    type: p.type,
    urls: p.urls ? [...p.urls].map((u) => u.trim()).sort() : undefined,
    seller: p.seller?.toLowerCase(),
    keyword: p.keyword?.toLowerCase() ?? null,
    categoryId: p.categoryId ?? null,
    maxListings: p.maxListings,
    filters: p.filters ?? {},
  });
}

export async function createScan(userId: string, input: ScanParams & { name?: string }) {
  await enforceAnalysisQuota(userId, "scan");
  const db = await getDb();
  await markStaleScans(userId);
  const paramsHash = sha256(normaliseForHash(input));
  const [dup] = await db
    .select({ id: schema.scans.id })
    .from(schema.scans)
    .where(and(and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo)), eq(schema.scans.paramsHash, paramsHash), inArray(schema.scans.status, ["queued", "running"])))
    .limit(1);
  if (dup) throw new AppError("DUPLICATE_SCAN", "An identical scan is already running. Open it to follow its progress.", { scanId: dup.id });

  const ctx = await getUserContext(userId);
  const providers = providersFor(ctx); // fail fast if no data source is configured
  const name =
    input.name?.trim() ||
    (input.type === "asin_list"
      ? `${input.urls?.length ?? 0} Amazon product${(input.urls?.length ?? 0) === 1 ? "" : "s"}`
      : input.type === "seller"
        ? `Seller: ${input.seller}${input.keyword ? ` · "${input.keyword}"` : ""}`
        : `Discover${input.keyword ? `: "${input.keyword}"` : ""}${input.categoryId ? ` · category ${input.categoryId}` : ""}`);
  const params: ScanParams = { type: input.type, urls: input.urls, seller: input.seller, keyword: input.keyword ?? null, categoryId: input.categoryId ?? null, maxListings: input.maxListings, filters: input.filters ?? {} };
  const [scan] = await db
    .insert(schema.scans)
    .values({ userId, type: input.type, name, status: "queued", stage: "Queued", params, paramsHash, isDemo: providers.mode === "demo", heartbeatAt: new Date() })
    .returning();
  await recordUsage(userId, "scan");
  const { enqueueScan } = await import("@/lib/jobs/queue");
  await enqueueScan(scan.id);
  return scan;
}

async function setScan(id: string, patch: Partial<typeof schema.scans.$inferInsert>) {
  const db = await getDb();
  await db.update(schema.scans).set({ ...patch, heartbeatAt: new Date() }).where(eq(schema.scans.id, id));
}

async function loadScan(id: string) {
  const db = await getDb();
  const [scan] = await db.select().from(schema.scans).where(eq(schema.scans.id, id)).limit(1);
  return scan ?? null;
}

/** Step 1: work out what to process. Returns the list of work items. */
export async function prepareScan(scanId: string): Promise<string[]> {
  const scan = await loadScan(scanId);
  if (!scan) throw new Error(`Scan ${scanId} not found`);
  if (scan.status === "cancelled") return [];
  const params = scan.params as ScanParams;
  await setScan(scanId, { status: "running", startedAt: new Date(), stage: params.type === "asin_list" ? "Fetching source products" : "Fetching marketplace listings" });
  const ctx = await getUserContext(scan.userId);
  const providers = providersFor(ctx);
  const warnings: string[] = [];
  let items: string[] = [];
  if (params.type === "asin_list") {
    items = [...new Set(params.urls ?? [])];
  } else if (params.type === "seller") {
    const res = await providers.marketplace.searchBySeller(params.seller!, { keyword: params.keyword, limit: Math.min(200, (params.maxListings ?? 30) * 3) });
    warnings.push(...res.warnings);
    items = res.listings.map((l) => l.listingId);
  } else {
    const res = await providers.marketplace.search(params.keyword ?? "", {
      categoryId: params.categoryId,
      minPrice: params.filters?.minPrice ?? null,
      maxPrice: params.filters?.maxPrice ?? null,
      condition: "new",
      limit: Math.min(200, (params.maxListings ?? 40) * 2),
    });
    warnings.push(...res.warnings);
    items = res.listings.map((l) => l.listingId);
  }
  if (params.type !== "asin_list" && items.length > (params.maxListings ?? 40) * 3) items = items.slice(0, (params.maxListings ?? 40) * 3);
  await setScan(scanId, { total: items.length, params: { ...params, workItems: items }, warnings, stage: items.length ? "Analysing" : "Nothing to analyse" });
  return items;
}

/** Step 2: process one work item. Never throws for item-level problems. */
export async function processScanItem(scanId: string, item: string): Promise<void> {
  const scan = await loadScan(scanId);
  if (!scan || scan.status === "cancelled" || scan.status === "failed") return;
  const params = scan.params as ScanParams;
  const db = await getDb();
  const ctx = await getUserContext(scan.userId);
  const providers = providersFor(ctx);
  const filters = params.filters ?? {};
  const skipped = { ...(params.skipped ?? {}) };
  let warning: string | null = null;
  let covered: string[] = [];
  let matched = 0;
  let strong = 0;

  try {
    if (params.type === "asin_list") {
      const out = await analyseForUser(ctx, { url: item }, { recordUsage: false });
      const r = out.result;
      const card = {
        kind: "product" as const,
        productId: out.productId,
        asin: r.product.asin,
        title: r.product.title,
        imageUrl: r.product.imageUrl,
        sourcePrice: r.profit.supplierPrice.value,
        medianPrice: r.competition.medianPrice,
        competitors: r.competition.matchedListings,
        uniqueSellers: r.competition.uniqueSellers,
        productSales: { windows: Object.fromEntries(Object.entries(r.sales.windows).map(([k, v]) => [k, v.value])), source: r.sales.source },
        lastSoldAt: r.sales.lastSoldAt.value,
        breakEven: r.profit.targets?.breakEven ?? null,
        profit: r.profit.result?.profit ?? null,
        marginPct: r.profit.result?.marginPct ?? null,
        matchConfidence: r.matchConfidence,
        opportunity: r.opportunity,
        verdict: r.verdict.code,
        scores: { demand: r.scores.demand.score, competition: r.scores.competition.score, profit: r.scores.profit.score, risk: r.scores.risk.score },
        isDemo: r.isDemo,
      };
      const pass = postfilter({ analysis: r } as never, filters);
      if (pass.pass) {
        await db.insert(schema.scanResults).values({
          scanId,
          productId: out.productId,
          title: r.product.title,
          imageUrl: r.product.imageUrl,
          price: r.profit.supplierPrice.value,
          sold30d: r.sales.windows[30].value,
          marginPct: r.profit.result?.marginPct ?? null,
          competitors: r.competition.uniqueSellers,
          opportunityScore: r.opportunity,
          verdict: r.verdict.code,
          data: card,
        });
        matched = r.competition.matchedListings > 0 ? 1 : 0;
        strong = r.verdict.code === "STRONG" || r.verdict.code === "EXCELLENT" ? 1 : 0;
      } else skipped[pass.reason] = (skipped[pass.reason] ?? 0) + 1;
    } else {
      const listing = (params.covered ?? []).includes(item) ? null : await providers.marketplace.getListing(item);
      if ((params.covered ?? []).includes(item)) {
        skipped.duplicate = (skipped.duplicate ?? 0) + 1;
      } else if (!listing) {
        skipped.unavailable = (skipped.unavailable ?? 0) + 1;
      } else {
        const { sales } = await new CompositeSalesProvider(providers.sales).getListingSales([listing]);
        const own = sales.get(listing.listingId) ?? null;
        const pre = prefilter(listing, own, filters);
        const passedCount = await db.select({ n: sql<number>`count(*)::int` }).from(schema.scanResults).where(eq(schema.scanResults.scanId, scanId));
        const maxResults = params.maxListings ?? 40;
        if (!pre.pass) {
          skipped[pre.reason] = (skipped[pre.reason] ?? 0) + 1;
        } else if (Number(passedCount[0]?.n ?? 0) >= maxResults) {
          skipped.limit = (skipped.limit ?? 0) + 1;
        } else {
          const o = await evaluateListing(ctx, providers, listing, { persist: true, listingSales: own });
          covered = o.analysis.listings.filter((l) => l.role === "competitor" && l.listing.listingId !== listing.listingId).map((l) => l.listing.listingId);
          const post = postfilter(o, filters);
          if (!post.pass) {
            skipped[post.reason] = (skipped[post.reason] ?? 0) + 1;
          } else {
            const card = opportunityCard(o);
            await db.insert(schema.scanResults).values({
              scanId,
              productId: o.productId,
              title: listing.title,
              imageUrl: listing.imageUrl,
              price: listing.price,
              sold30d: own?.windows[30] ?? null,
              marginPct: card.marginPct,
              competitors: card.uniqueSellers,
              opportunityScore: card.opportunity,
              verdict: card.verdict,
              data: card,
            });
            matched = o.supplier ? 1 : 0;
            strong = card.verdict === "STRONG" || card.verdict === "EXCELLENT" ? 1 : 0;
          }
        }
      }
    }
  } catch (err) {
    const e = toAppError(err);
    if (e.code === "RATE_LIMITED" || e.code === "PROVIDER_AUTH" || e.code === "PROVIDER_NOT_CONFIGURED") {
      // Systemic problems stop the scan with a clear message instead of failing every item.
      await setScan(scanId, { status: "failed", error: e.message, finishedAt: new Date(), stage: "Failed" });
      return;
    }
    warning = `${item.length > 60 ? `${item.slice(0, 57)}…` : item}: ${e.message}`;
  }

  await db
    .update(schema.scans)
    .set({
      processed: sql`${schema.scans.processed} + 1`,
      matchesFound: sql`${schema.scans.matchesFound} + ${matched}`,
      strongFound: sql`${schema.scans.strongFound} + ${strong}`,
      params: { ...params, skipped, covered: [...new Set([...(params.covered ?? []), ...covered])] },
      ...(warning ? { warnings: sql`${schema.scans.warnings} || ${JSON.stringify([warning])}::jsonb` } : {}),
      heartbeatAt: new Date(),
    })
    .where(eq(schema.scans.id, scanId));
}

/** Step 3: mark complete and summarise anything we skipped. */
export async function finishScan(scanId: string) {
  const scan = await loadScan(scanId);
  if (!scan || scan.status === "cancelled" || scan.status === "failed") return;
  const params = scan.params as ScanParams;
  const s = params.skipped ?? {};
  const notes: string[] = [];
  if (s.no_sales_data) notes.push(`${s.no_sales_data} listing(s) had no sold data, so they couldn't be checked against your minimum-sold filter and were left out.`);
  if (s.sold) notes.push(`${s.sold} listing(s) sold fewer than your minimum in the selected period.`);
  if (s.price) notes.push(`${s.price} listing(s) were outside your price range.`);
  if (s.margin) notes.push(`${s.margin} result(s) were below your minimum margin (or had no supplier price).`);
  if (s.competition) notes.push(`${s.competition} result(s) had more competitors than your maximum.`);
  if (s.opportunity) notes.push(`${s.opportunity} result(s) were below your minimum opportunity score.`);
  if (s.limit) notes.push(`${s.limit} listing(s) weren't analysed because the result limit was reached.`);
  if (s.unavailable) notes.push(`${s.unavailable} listing(s) were no longer available.`);
  if (s.duplicate) notes.push(`${s.duplicate} listing(s) were the same product as an earlier result and were merged into it.`);
  await setScan(scanId, {
    status: "completed",
    finishedAt: new Date(),
    stage: "Scan complete",
    warnings: [...((scan.warnings as string[]) ?? []), ...notes],
  });
}

export async function failScan(scanId: string, message: string) {
  await setScan(scanId, { status: "failed", error: message, finishedAt: new Date(), stage: "Failed" });
}

/** Inline runner: the whole pipeline in this Node process (local development). */
export async function runScanInline(scanId: string) {
  try {
    const items = await prepareScan(scanId);
    for (const item of items) {
      const s = await loadScan(scanId);
      if (!s || s.status !== "running") return;
      await processScanItem(scanId, item);
    }
    await finishScan(scanId);
  } catch (err) {
    await failScan(scanId, toAppError(err).message);
  }
}

/** Inline scans die with the server; flag them so the UI doesn't spin forever. */
export async function markStaleScans(userId?: string) {
  if (env().JOB_RUNNER !== "inline") return; // Inngest retries and tracks its own runs
  const db = await getDb();
  const cutoff = new Date(Date.now() - STALE_MS);
  await db
    .update(schema.scans)
    .set({ status: "failed", stage: "Failed", error: "The scan stopped responding (the server may have restarted). Start it again — results saved so far are kept.", finishedAt: new Date() })
    .where(and(inArray(schema.scans.status, ["running", "queued"]), lt(schema.scans.heartbeatAt, cutoff), ...(userId ? [and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo))] : [])));
}

export async function cancelScan(userId: string, scanId: string) {
  const db = await getDb();
  const res = await db
    .update(schema.scans)
    .set({ status: "cancelled", stage: "Cancelled", finishedAt: new Date() })
    .where(and(eq(schema.scans.id, scanId), and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo)), inArray(schema.scans.status, ["queued", "running"])))
    .returning({ id: schema.scans.id });
  if (!res.length) throw new AppError("CONFLICT", "This scan isn't running.");
}

export async function getScan(userId: string, scanId: string, sort: "opportunity" | "sold" | "margin" | "price" | "recent" = "opportunity") {
  const db = await getDb();
  await markStaleScans(userId);
  const [scan] = await db.select().from(schema.scans).where(and(eq(schema.scans.id, scanId), and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo)))).limit(1);
  if (!scan) return null;
  const order =
    sort === "sold"
      ? sql`${schema.scanResults.sold30d} desc nulls last`
      : sort === "margin"
        ? sql`${schema.scanResults.marginPct} desc nulls last`
        : sort === "price"
          ? sql`${schema.scanResults.price} asc nulls last`
          : sort === "recent"
            ? sql`${schema.scanResults.createdAt} desc`
            : sql`${schema.scanResults.opportunityScore} desc nulls last, (${schema.scanResults.data}->>'discoveryScore')::int desc nulls last`;
  const results = await db.select().from(schema.scanResults).where(eq(schema.scanResults.scanId, scanId)).orderBy(order).limit(200);
  const { workItems, covered, ...params } = scan.params as ScanParams;
  void workItems;
  void covered;
  // product results show each product's CURRENT decision — the same one its product page shows
  const running = scan.status === "running" || scan.status === "queued";
  const productIds = running ? [] : results.map((r) => (r.data as { productId?: unknown }).productId).filter((id): id is string => typeof id === "string");
  const decisions = productIds.length ? await getProductDecisions(userId, productIds).catch(() => new Map()) : new Map();
  const withDecisions = decisions.size
    ? results.map((r) => {
        const id = (r.data as { productId?: unknown }).productId;
        const d = typeof id === "string" ? decisions.get(id) : undefined;
        return d ? { ...r, data: { ...(r.data as object), decision: d.decision, strength: d.strength } } : r;
      })
    : results;
  return {
    scan: { ...scan, params, progress: scan.total ? Math.round((scan.processed / scan.total) * 100) : scan.status === "completed" ? 100 : 0 },
    results: withDecisions,
  };
}

export async function listScans(userId: string) {
  const db = await getDb();
  await markStaleScans(userId);
  return db
    .select({
      id: schema.scans.id,
      name: schema.scans.name,
      type: schema.scans.type,
      status: schema.scans.status,
      stage: schema.scans.stage,
      total: schema.scans.total,
      processed: schema.scans.processed,
      matchesFound: schema.scans.matchesFound,
      strongFound: schema.scans.strongFound,
      isDemo: schema.scans.isDemo,
      createdAt: schema.scans.createdAt,
      finishedAt: schema.scans.finishedAt,
      error: schema.scans.error,
    })
    .from(schema.scans)
    .where(and(eq(schema.scans.userId, userId), realEvidence(schema.scans.isDemo)))
    .orderBy(desc(schema.scans.createdAt))
    .limit(50);
}
