import { monitoringFor } from "../monitoring/service";
import "server-only";
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { buildCase } from "@/lib/analyst/case";
import { decisionFromVerdict } from "@/lib/analyst/decision";
import { EvidencePool } from "@/lib/analyst/provenance";
import { AppError } from "@/lib/api/errors";
import { productAsin } from "@/lib/domain/product-identity";
import { normalizeGtin } from "@/lib/domain/text";
import { validateRecords } from "@/lib/ingestion/schemas";
import { identifyMatch, rowSubject } from "@/lib/market/identity";
import { buildSellerProducts, groupObservedProducts, type SellerEvidenceRow, type SellerProduct } from "@/lib/market/seller-products";
import { sellerScopeOf } from "@/lib/market/seller-scope";
import type { MarketSnapshot } from "@/lib/market/types";
import { buildRadar, searchLevelDemand, type CandidateSupplier, type RadarCandidate, type RadarInput, type RadarResult, type RawCandidate } from "@/lib/opportunity/radar";
import { buildDossiers } from "../analyst/dossier-service";
import { loadUserSettings } from "../intelligence/observation-service";
import { analyseCaptureProduct } from "../ingestion/import-service";
import { loadProductRow, productIdentity } from "../market/market-capture";
import { toRow, toSnapshot } from "../market/market-intelligence-service";

/**
 * Opportunity Radar read model + actions.
 *
 * Reads ONLY what this user already has — their products, eBay searches and seller pages they
 * captured with the Companion, supplier pages, Product Research imports and single eBay listings —
 * and hands it to the pure radar engine. Nothing is fetched. Promoting a candidate creates a normal
 * product from what Arbitra already knows (title, brand, model, GTIN, supplier offer) and reuses the
 * matched eBay sales it was found in, so the user never re-enters or re-captures known facts.
 */

const MARKET_DAYS = 120;
const SUPPLIER_DAYS = 180;
const RESEARCH_DAYS = 365;
const MAX_ROWS = 20_000;

const bmKey = (brand: string | null | undefined, model: string | null | undefined) => {
  const b = (brand ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const m = (model ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return b && m ? `bm:${b}|${m}` : null;
};
const identityKeys = (x: { asin?: string | null; gtin?: string | null; brand?: string | null; model?: string | null }) => {
  const g = normalizeGtin(x.gtin ?? null);
  return [x.asin ? `asin:${x.asin.toUpperCase()}` : null, g ? `gtin:${g}` : null, bmKey(x.brand, x.model)].filter((k): k is string => Boolean(k));
};
const USED = /\b(used|pre-?owned|for parts|spares|faulty|not working|refurbished)\b/i;

function supplierName(url: string | null | undefined, fallback: string): string {
  if (url && /amazon\./i.test(url)) return "Amazon UK";
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : fallback;
  } catch {
    return fallback;
  }
}

/** "#3 in Best Sellers in Power Strips · 1K+ bought in past month" from a list capture's attributes. */
function listSignal(attrs: Record<string, string>): { text: string; rank: number | null } | null {
  const rank = attrs.Rank ? Number(attrs.Rank.replace(/[^0-9]/g, "")) || null : null;
  const parts = [rank && attrs.List ? `#${rank} in ${attrs.List.replace(/^Amazon Best Sellers:?\s*/i, "")}` : rank ? `#${rank} on the list` : null, attrs.Badge ?? null, attrs.Bought ?? null].filter((x): x is string => Boolean(x));
  return parts.length ? { text: parts.join(" · "), rank } : null;
}

function groupCandidate(p: SellerProduct, kind: "ebay_search" | "ebay_seller", label: string, seller: string | null): RawCandidate {
  return {
    title: p.title,
    brand: p.brand,
    model: p.model,
    gtin: p.gtin,
    keys: [...identityKeys(p), ...p.itemIds.slice(0, 40).map((id) => `item:${id}`)],
    source: { kind, ref: p.snapshotIds.join(","), label, observedAt: p.latestObservedAt, snapshotIds: kind === "ebay_search" ? p.snapshotIds : undefined },
    demand: { scope: kind === "ebay_search" ? "broad_search" : "one_seller", level: p.soldObserved > 0 ? p.demandLevel : null, atLeast: p.demandAtLeast, soldIn30: p.soldObserved > 0 ? p.soldIn30 : 0, soldObserved: p.soldObserved, lastSoldAt: p.lastSoldAt, context: seller },
    soldPrice: p.typicalSoldPrice !== null ? { value: p.typicalSoldPrice, includesPostage: p.soldPriceIncludesPostage } : null,
    askingPrice: p.typicalAskingPrice,
    competition: kind === "ebay_search" ? { level: p.competitionLevel, listings: p.activeListings || null, sellers: p.sellers } : null,
  };
}

/** Everything the radar reads for one user (exported for tests). */
export async function loadRadarInput(db: Db, userId: string, now: Date): Promise<RadarInput> {
  const marketSince = new Date(now.getTime() - MARKET_DAYS * 86_400_000);
  // unlinked eBay results pages and their rows load alongside the product case files
  const snapPromise = db.select().from(schema.marketSnapshots).where(and(eq(schema.marketSnapshots.userId, userId), isNull(schema.marketSnapshots.productId), inArray(schema.marketSnapshots.kind, ["search", "sold", "completed"]), gte(schema.marketSnapshots.observedAt, marketSince))).orderBy(desc(schema.marketSnapshots.observedAt)).limit(2_000);
  const snapObsPromise = snapPromise.then((rows) => (rows.length ? db.select().from(schema.marketObservations).where(and(eq(schema.marketObservations.userId, userId), inArray(schema.marketObservations.snapshotId, rows.map((s) => s.id)))).limit(MAX_ROWS) : []));
  const [settings, bundle, actions, snapRows, snapObs, supplierRows, researchRows, listingRows] = await Promise.all([
    loadUserSettings(db, userId),
    buildDossiers(db, userId, { limit: 200, now }),
    db.select().from(schema.opportunityActions).where(eq(schema.opportunityActions.userId, userId)).limit(5_000),
    snapPromise,
    snapObsPromise,
    db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.userId, userId), isNull(schema.supplierObservations.productId), gte(schema.supplierObservations.observedAt, new Date(now.getTime() - SUPPLIER_DAYS * 86_400_000)))).orderBy(desc(schema.supplierObservations.observedAt)).limit(1_000),
    db.select().from(schema.marketResearchObservations).where(and(eq(schema.marketResearchObservations.userId, userId), isNull(schema.marketResearchObservations.productId), gte(schema.marketResearchObservations.observedAt, new Date(now.getTime() - RESEARCH_DAYS * 86_400_000)))).orderBy(desc(schema.marketResearchObservations.observedAt)).limit(200),
    db.select().from(schema.listingObservations).where(and(eq(schema.listingObservations.userId, userId), isNull(schema.listingObservations.productId))).orderBy(desc(schema.listingObservations.observedAt)).limit(200),
  ]);

  const candidates: RawCandidate[] = [];
  const promotedKeys = new Map<string, string[]>();
  const rejected = new Map<string, string | null>();
  for (const a of actions) {
    const keys = Array.isArray(a.keys) ? (a.keys as unknown[]).filter((k): k is string => typeof k === "string") : [];
    if (a.state === "rejected") for (const k of [a.candidateKey, ...keys]) rejected.set(k, a.reason ?? null);
    if (a.state === "promoted" && a.productId) promotedKeys.set(a.productId, [...(promotedKeys.get(a.productId) ?? []), a.candidateKey, ...keys]);
  }

  // 1. your products — the authoritative decision from the same engine as the product page
  const pool = new EvidencePool(now);
  for (const d of bundle.dossiers) {
    const result = bundle.results.get(d.productId);
    if (!result) continue;
    const p = result.product;
    const c = buildCase(d, pool, { now, minMarginPct: settings.minMarginPct });
    const market = d.evidence?.market ?? null;
    const r = d.evidence?.research ?? null;
    const productScope = market && market.demandScope === "product" && market.demandLevel !== null;
    const researchRate = r && r.totalSold !== null && r.periodDays ? Math.round((r.totalSold / r.periodDays) * 30) : null;
    const supplierPrice = d.profit.supplierPrice;
    candidates.push({
      title: d.title,
      brand: p.brand,
      model: p.model,
      gtin: p.gtin,
      asin: p.asin,
      mpn: p.mpn,
      category: d.category,
      imageUrl: p.imageUrl,
      productId: d.productId,
      isDemo: d.isDemo,
      keys: [`product:${d.productId}`, ...identityKeys(p), ...(promotedKeys.get(d.productId) ?? [])],
      source: { kind: "product", ref: d.productId, label: "Your product", observedAt: market?.latestObservedAt ?? p.checkedAt ?? null },
      product: {
        decision: decisionFromVerdict(c.verdict.code),
        strength: c.strength.strength,
        opportunity: c.strength.strength === "RESEARCH_REQUIRED" ? null : d.opportunity.score,
        netProfit: d.profit.netProfit,
        marginPct: d.profit.marginPct,
        excludesPostage: d.profit.ownPostage === null || d.profit.ownPostage === undefined,
        meetsMinimums: d.profit.meetsMinProfit === null || d.profit.meetsMinMargin === null ? null : d.profit.meetsMinProfit && d.profit.meetsMinMargin,
        salePrice: d.profit.salePrice,
        salePriceIsSold: d.profit.salePriceBasis === "observed_sold" || d.profit.salePriceBasis === "research_sold",
        missing: d.profit.missing,
      },
      demand: productScope
        ? { scope: "product_search", level: market.demandLevel, atLeast: market.sellingNowAtLeast, soldIn30: market.sales30, soldObserved: market.sameProductSales, lastSoldAt: null }
        : researchRate !== null
          ? { scope: "search_level", level: searchLevelDemand(researchRate, settings.strongSales30), atLeast: false, soldIn30: researchRate, soldObserved: r!.totalSold, lastSoldAt: null, context: r!.query }
          : null,
      soldPrice: market && market.priceBasis === "sold" && market.typicalPrice !== null ? { value: market.typicalPrice, includesPostage: market.typicalPriceIncludesPostage } : null,
      competition: market && market.competition.scope === "product" ? { level: market.competition.level, listings: market.competition.listings, sellers: market.competition.sellers } : null,
      supplier: supplierPrice !== null ? { name: supplierName(p.url, "Supplier"), price: supplierPrice, postage: p.shipping.value, currency: d.currency, url: p.url || null, ref: p.asin, stock: p.availability.value === "limited" ? "low_stock" : (p.availability.value ?? "unknown"), observedAt: p.checkedAt } : null,
    });
  }

  // 2 + 3. eBay results pages not linked to a product: wider searches, and sellers' own pages
  if (snapRows.length) {
    const obs = snapObs;
    const rowsBySnap = new Map<string, SellerEvidenceRow[]>();
    for (const o of obs) {
      const list = rowsBySnap.get(o.snapshotId) ?? [];
      list.push({ ...toRow(o), identifiers: (o.identifiers as SellerEvidenceRow["identifiers"]) ?? null });
      rowsBySnap.set(o.snapshotId, list);
    }
    const broad: { snaps: MarketSnapshot[]; rows: SellerEvidenceRow[] } = { snaps: [], rows: [] };
    const bySeller = new Map<string, { snaps: MarketSnapshot[]; rows: SellerEvidenceRow[] }>();
    for (const s of snapRows) {
      const scope = sellerScopeOf(s.sourceUrl);
      const rows = rowsBySnap.get(s.id) ?? [];
      if (!scope.scoped) {
        broad.snaps.push(toSnapshot(s));
        broad.rows.push(...rows.filter((r) => !USED.test(r.condition ?? "")));
      } else if (scope.seller) {
        const g = bySeller.get(scope.seller) ?? { snaps: [], rows: [] };
        g.snaps.push(toSnapshot(s));
        g.rows.push(...rows);
        bySeller.set(scope.seller, g);
      }
    }
    const queries = new Map(snapRows.map((s) => [s.id, s.query]));
    if (broad.rows.length) {
      for (const p of groupObservedProducts(broad.rows, broad.snaps, now, { strongSales30: settings.strongSales30 })) {
        const q = [...new Set(p.snapshotIds.map((id) => queries.get(id)).filter(Boolean))].slice(0, 2);
        candidates.push(groupCandidate(p, "ebay_search", q.length ? `eBay search “${q.join("”, “")}”` : "eBay search you captured", null));
      }
    }
    for (const [seller, g] of bySeller) {
      const res = buildSellerProducts({ seller, snapshots: g.snaps, rows: g.rows, now, strongSales30: settings.strongSales30 });
      for (const p of res.products) candidates.push(groupCandidate(p, "ebay_seller", `${seller}'s eBay pages`, seller));
    }
  }

  // 4. supplier pages captured without a product (latest offer per item)
  const seenSupplier = new Set<string>();
  const isList = (o: (typeof supplierRows)[number]) => Boolean((o.attributes as Record<string, string> | null)?.List);
  // newest first, but a product page you captured (delivery, stock, brand) wins over a list tile for the same item
  const ordered = [...supplierRows].sort((a, b) => Number(isList(a)) - Number(isList(b)) || b.observedAt.getTime() - a.observedAt.getTime());
  for (const o of ordered) {
    const key = (o.supplierRef ?? o.productUrl ?? o.title).toLowerCase();
    if (seenSupplier.has(key)) continue;
    seenSupplier.add(key);
    const asin = productAsin(o.supplierRef, o.productUrl);
    const attrs = (o.attributes ?? {}) as Record<string, string>;
    const supplier: CandidateSupplier = { name: o.supplier, price: o.price, postage: o.postage, currency: o.currency, url: o.productUrl, ref: o.supplierRef, stock: o.stockStatus as CandidateSupplier["stock"], observedAt: o.observedAt.toISOString(), fromList: Boolean(attrs.List) };
    candidates.push({
      title: o.title,
      brand: o.brand,
      asin,
      model: attrs.Model ?? null,
      category: attrs.Category ?? null,
      imageUrl: attrs.Image && /^https?:\/\//.test(attrs.Image) ? attrs.Image : null,
      keys: [...identityKeys({ asin, brand: o.brand, model: attrs.Model }), ...(o.supplierRef ? [`ref:${o.supplier.toLowerCase()}:${o.supplierRef.toUpperCase()}`] : [])],
      source: { kind: "supplier", ref: o.id, label: attrs.List ? `${o.supplier}: ${attrs.List}` : `${o.supplier} page you captured`, observedAt: supplier.observedAt, supplierObservationId: o.id },
      supplier,
      supplierSignal: listSignal(attrs),
    });
  }

  // 5. Product Research searches — search-level demand, never this exact product's
  for (const r of researchRows) {
    const rate = r.totalSold !== null && r.periodDays ? Math.round((r.totalSold / r.periodDays) * 30) : null;
    candidates.push({
      title: r.query,
      keys: [`q:${r.query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`],
      source: { kind: "research", ref: r.id, label: `Product Research “${r.query}”`, observedAt: r.observedAt.toISOString() },
      demand: rate !== null ? { scope: "search_level", level: searchLevelDemand(rate, settings.strongSales30), atLeast: false, soldIn30: rate, soldObserved: r.totalSold, lastSoldAt: null, context: r.query } : null,
    });
  }

  // 6. single eBay listings the user viewed — an asking price, never dated demand
  for (const l of listingRows) {
    if (!l.title) continue;
    candidates.push({
      title: l.title,
      keys: l.listingId ? [`item:${l.listingId}`] : [],
      source: { kind: "ebay_listing", ref: l.id, label: "eBay listing you captured", observedAt: l.observedAt.toISOString() },
      askingPrice: l.price,
    });
  }

  return {
    candidates,
    settings: { fees: settings.fees, minProfit: settings.minProfit, minMarginPct: settings.minMarginPct, strongSales30: settings.strongSales30, currency: settings.currency },
    rejected,
    now,
  };
}

export async function getOpportunityRadar(userId: string, opts: { now?: Date; db?: Db } = {}): Promise<RadarResult> {
  const now = opts.now ?? new Date();
  const db = opts.db ?? (await getDb());
  const radar = buildRadar(await loadRadarInput(db, userId, now));
  const monitoring = await monitoringFor(userId, radar.candidates.flatMap(c => c.productId ? [c.productId] : []), now, "30D", db);
  for (const c of radar.candidates) if(c.productId) c.monitoring = monitoring.get(c.productId)?.radar ?? null;
  return radar;
}

// ---------------------------------------------------------------------------
// Actions — the user's own choices
// ---------------------------------------------------------------------------

const KEY = /^[a-z]+:[^\s]{1,200}$/i;
const cleanKeys = (keys: unknown): string[] => (Array.isArray(keys) ? [...new Set(keys.filter((k): k is string => typeof k === "string" && KEY.test(k)))].slice(0, 80) : []);

async function upsertAction(db: Db, userId: string, v: { id: string; keys: string[]; state: "rejected" | "promoted"; productId?: string | null; reason?: string | null; title?: string | null }) {
  await db
    .insert(schema.opportunityActions)
    .values({ userId, candidateKey: v.id, keys: v.keys, state: v.state, productId: v.productId ?? null, reason: v.reason ?? null, title: v.title ?? null })
    .onConflictDoUpdate({ target: [schema.opportunityActions.userId, schema.opportunityActions.candidateKey], set: { keys: v.keys, state: v.state, productId: v.productId ?? null, reason: v.reason ?? null, title: v.title ?? null, updatedAt: new Date() } });
}

export async function rejectCandidate(userId: string, input: { id: string; keys?: unknown; title?: string | null; reason?: string | null }, dbIn?: Db): Promise<void> {
  if (!KEY.test(input.id)) throw new AppError("VALIDATION", "Unknown candidate.");
  const db = dbIn ?? (await getDb());
  await upsertAction(db, userId, { id: input.id, keys: cleanKeys([input.id, ...((input.keys as unknown[]) ?? [])]), state: "rejected", reason: input.reason?.slice(0, 300) ?? null, title: input.title?.slice(0, 300) ?? null });
}

export async function restoreCandidate(userId: string, input: { id: string; keys?: unknown }, dbIn?: Db): Promise<void> {
  const db = dbIn ?? (await getDb());
  const keys = cleanKeys([input.id, ...((input.keys as unknown[]) ?? [])]);
  const rows = await db.select({ id: schema.opportunityActions.id, candidateKey: schema.opportunityActions.candidateKey, keys: schema.opportunityActions.keys }).from(schema.opportunityActions).where(and(eq(schema.opportunityActions.userId, userId), eq(schema.opportunityActions.state, "rejected")));
  const hit = rows.filter((r) => keys.includes(r.candidateKey) || cleanKeys(r.keys).some((k) => keys.includes(k)));
  if (hit.length) await db.delete(schema.opportunityActions).where(and(eq(schema.opportunityActions.userId, userId), inArray(schema.opportunityActions.id, hit.map((r) => r.id))));
}

/** Copy a captured page into this product's market history, re-matching every row to its identity. */
async function adoptSnapshot(db: Db, userId: string, productId: string, snapshotId: string): Promise<number> {
  const product = await loadProductRow(db, productId);
  if (!product) return 0;
  const [snap] = await db.select().from(schema.marketSnapshots).where(and(eq(schema.marketSnapshots.id, snapshotId), eq(schema.marketSnapshots.userId, userId), isNull(schema.marketSnapshots.productId))).limit(1);
  if (!snap || sellerScopeOf(snap.sourceUrl).scoped) return 0; // one seller's page never becomes a product's market
  const rows = await db.select().from(schema.marketObservations).where(and(eq(schema.marketObservations.snapshotId, snap.id), eq(schema.marketObservations.userId, userId)));
  const source = productIdentity(product);
  const { id: _id, createdAt: _c, ...snapValues } = snap;
  void _id;
  void _c;
  const [copy] = await db
    .insert(schema.marketSnapshots)
    .values({ ...snapValues, productId, provenance: { ...(snap.provenance as Record<string, unknown>), reusedFrom: snap.id, reusedBy: "opportunity_radar" } })
    .returning({ id: schema.marketSnapshots.id });
  let matched = 0;
  const values = rows.map((r) => {
    const { id: _rid, createdAt: _rc, ...rest } = r;
    void _rid;
    void _rc;
    const ids = (r.identifiers ?? {}) as { brand?: string | null; model?: string | null; mpn?: string | null; gtin?: string | null };
    const m = identifyMatch(source, rowSubject({ title: r.title, condition: r.condition, ...ids }));
    if (m.matchClass === "EXACT" || m.matchClass === "STRONG") matched++;
    return { ...rest, snapshotId: copy.id, productId, matchClass: m.matchClass, matchScore: Math.max(0, Math.min(100, m.score)), matchReasons: { label: m.label, matched: m.matched.slice(0, 8), differences: m.differences.slice(0, 8) } };
  });
  for (let k = 0; k < values.length; k += 100) await db.insert(schema.marketObservations).values(values.slice(k, k + 100));
  return matched;
}

export interface PromoteResult {
  productId: string;
  href: string;
  created: boolean;
  reusedSales: number;
  candidate: Pick<RadarCandidate, "id" | "title" | "label">;
}

/**
 * RESEARCH THIS PRODUCT: turn a candidate into a normal product. Known facts are reused (title,
 * brand, model, GTIN, the supplier offer you captured); matched rows from the eBay searches it was
 * found in become its first market evidence. Without a supplier offer the product starts with its
 * supplier "not chosen yet" — its page then asks for the source price.
 */
export async function promoteCandidate(userId: string, candidateId: string, opts: { now?: Date; db?: Db } = {}): Promise<PromoteResult> {
  const now = opts.now ?? new Date();
  const db = opts.db ?? (await getDb());
  const radar = await getOpportunityRadar(userId, { now, db });
  const c = [...radar.candidates, ...radar.rejected].find((x) => x.id === candidateId || x.keys.includes(candidateId));
  if (!c) throw new AppError("NOT_FOUND", "That opportunity is no longer on your radar — refresh the page.");
  if (c.productId) return { productId: c.productId, href: `/products/${c.productId}`, created: false, reusedSales: 0, candidate: { id: c.id, title: c.title, label: c.label } };

  const supplierSource = c.supplier ? c.sources.find((s) => s.kind === "supplier" && s.supplierObservationId) : undefined;
  const obsId = supplierSource?.supplierObservationId ?? null;
  const [obs] = obsId ? await db.select().from(schema.supplierObservations).where(and(eq(schema.supplierObservations.id, obsId), eq(schema.supplierObservations.userId, userId))).limit(1) : [];

  const raw = obs
    ? { kind: "supplier_product", dedupeKey: `radar:${obs.dedupeKey}`.slice(0, 200), supplier: obs.supplier, productUrl: obs.productUrl, supplierRef: obs.supplierRef, title: obs.title, price: obs.price, postage: obs.postage, currency: obs.currency, deliveryEstimate: obs.deliveryEstimate, deliveryDaysMin: obs.deliveryDaysMin, deliveryDaysMax: obs.deliveryDaysMax, stockStatus: obs.stockStatus, variation: obs.variation, brand: obs.brand ?? c.brand, attributes: obs.attributes ?? {}, productId: null, provenance: obs.provenance }
    : {
        kind: "supplier_product",
        dedupeKey: `radar-idea:${c.id}`.slice(0, 200),
        supplier: "Supplier not chosen yet",
        productUrl: null,
        supplierRef: null,
        title: c.title,
        price: null,
        postage: null,
        currency: radar.candidates[0]?.supplier?.currency ?? "GBP",
        deliveryEstimate: null,
        deliveryDaysMin: null,
        deliveryDaysMax: null,
        stockStatus: "unknown",
        variation: null,
        brand: c.brand,
        attributes: {},
        productId: null,
        provenance: { source: "supplier_observation", label: "Opportunity Radar", sourceType: "manual", importedAt: now.toISOString(), observedAt: now.toISOString(), confidence: 0.5, rawRef: null, historical: true },
      };
  const valid = validateRecords("supplier_products", [JSON.parse(JSON.stringify(raw))], now).valid[0];
  if (!valid || valid.kind !== "supplier_product") throw new AppError("VALIDATION", "Arbitra couldn't build a product from this opportunity.");
  const made = await analyseCaptureProduct(db, userId, valid, null, { model: c.model, gtin: c.gtin, imageUrl: c.imageUrl, category: c.category });

  if (obs) await db.update(schema.supplierObservations).set({ productId: made.id }).where(and(eq(schema.supplierObservations.id, obs.id), eq(schema.supplierObservations.userId, userId), isNull(schema.supplierObservations.productId)));
  let reusedSales = 0;
  const snapshotIds = [...new Set(c.sources.flatMap((s) => (s.kind === "ebay_search" ? (s.snapshotIds ?? []) : [])))].slice(0, 50);
  for (const id of snapshotIds) reusedSales += await adoptSnapshot(db, userId, made.id, id);
  await upsertAction(db, userId, { id: c.id, keys: c.keys, state: "promoted", productId: made.id, title: c.title });
  return { productId: made.id, href: `/products/${made.id}`, created: made.created, reusedSales, candidate: { id: c.id, title: c.title, label: c.label } };
}

/** Count of radar candidates per label (dashboard / analyst summaries). */
export async function radarSummary(userId: string, opts: { now?: Date; db?: Db; limit?: number } = {}) {
  const radar = await getOpportunityRadar(userId, opts);
  return { counts: radar.counts, top: radar.candidates.slice(0, opts.limit ?? 5), generatedAt: radar.generatedAt };
}

