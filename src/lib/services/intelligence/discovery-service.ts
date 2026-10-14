import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, schema, type Db } from "@/lib/db/client";
import { buildDossiers } from "../analyst/dossier-service";
import { buildCase } from "@/lib/analyst/case";
import { decisionFromVerdict, DECISION_LABELS, STRENGTH_LABELS } from "@/lib/analyst/decision";
import { EvidencePool } from "@/lib/analyst/provenance";
import { loadUserSettings } from "./observation-service";
import type { DiscoveryItem } from "@/lib/intelligence/discovery";

/** Discovery works entirely from this user's saved evidence. No provider calls. */
export async function storedDiscovery(userId: string, dbIn?: Db): Promise<DiscoveryItem[]> {
  const db = dbIn ?? await getDb();
  const [bundle, research, listings, trends, captures] = await Promise.all([
    buildDossiers(db, userId, { limit: 200, now: new Date() }),
    db.select().from(schema.marketResearchObservations).where(and(eq(schema.marketResearchObservations.userId, userId), isNull(schema.marketResearchObservations.productId))).orderBy(desc(schema.marketResearchObservations.observedAt)).limit(100),
    db.select().from(schema.ownListingSnapshots).where(and(eq(schema.ownListingSnapshots.userId, userId), isNull(schema.ownListingSnapshots.productId))).orderBy(desc(schema.ownListingSnapshots.observedAt)).limit(100),
    db.select().from(schema.trendObservations).where(and(eq(schema.trendObservations.userId, userId), isNull(schema.trendObservations.productId))).orderBy(desc(schema.trendObservations.observedAt)).limit(100),
    db.select().from(schema.listingObservations).where(and(eq(schema.listingObservations.userId, userId), isNull(schema.listingObservations.productId))).orderBy(desc(schema.listingObservations.observedAt)).limit(100),
  ]);
  const settings = await loadUserSettings(db, userId);
  const now = new Date();
  const pool = new EvidencePool(now);
  const items: DiscoveryItem[] = bundle.dossiers.map((d) => {
    const c = buildCase(d, pool, { now, minMarginPct: settings.minMarginPct });
    const decision = decisionFromVerdict(c.verdict.code);
    const result = bundle.results.get(d.productId)!;
    const r = d.evidence?.research;
    const hasSales = !d.historicalSalesUnavailable && d.salesEvidence !== "estimated" && !d.isDemo;
    const canRank = hasSales && d.profit.marginPct !== null && ["MEDIUM", "HIGH", "VERY_HIGH"].includes(d.intelConfidence.level);
    const sourceTimes = [result.product.source === "unavailable" ? null : result.product.checkedAt, d.evidence?.supplier?.observedAt, r?.observedAt, d.captures.latestAt].filter((t): t is string => Boolean(t)).sort();
    return { id: d.productId, title: d.title, href: d.href, category: d.category, currency: d.currency,
      price: d.profit.supplierPrice, margin: d.profit.marginPct, sellers: d.market.uniqueSellers ?? d.evidence?.listings?.sellers ?? r?.sellerCount ?? null,
      soldPerDay: hasSales && r?.totalSold !== null && r?.totalSold !== undefined && r.periodDays && r.periodDays > 0 ? r.totalSold / r.periodDays : null,
      velocityBasis: r?.periodDays ? `Product Research query “${r.query}”, ${r.periodDays} days; not exact-product sales` : null,
      observedAt: sourceTimes.at(-1) ?? null, confidence: d.intelConfidence.level, opportunity: canRank ? d.opportunity.score : null,
      // a missing match is an evidence gap, not a product risk
      risk: Boolean(d.classification?.concerns.some((c) => c.severity >= 2 && c.dimension !== "match") || d.productRisks.some((r) => r.severity >= 2)),
      stock: d.evidence?.supplier?.stockStatus ?? result.product.availability.value, seasons: d.seasonal?.eventIds ?? [], provenance: d.evidenceBadges.filter((b) => b !== "DEMO_DATA"),
      decision, strength: c.strength.strength, velocitySearchLevel: d.salesEvidence === "research",
      note: canRank ? `${DECISION_LABELS[decision]} · ${STRENGTH_LABELS[c.strength.strength].toLowerCase()} — ${c.strength.reasons[0] ?? ""} Margin is estimated from ${d.profit.salePriceBasis === "research_sold" ? "the average sold price in your Product Research" : d.profit.salePriceBasis.replaceAll("_", " ")}.` : `${DECISION_LABELS[decision]} — ${c.strength.gaps.filter((g) => g.blocking).map((g) => g.label.toLowerCase()).join(", ") || "evidence too weak"} needed before ranking. Missing facts stay unavailable.`,
    };
  });
  const seed = (id: string, title: string, at: Date, provenance: string): DiscoveryItem => ({ id, title, href: "/data", category: null, currency: "GBP", price: null, margin: null, sellers: null, soldPerDay: null, velocityBasis: null, observedAt: at.toISOString(), confidence: "INSUFFICIENT_DATA", opportunity: null, risk: false, stock: null, seasons: [], provenance: [provenance], note: "RESEARCH REQUIRED — link this observation to a product in Data Inbox to combine evidence." });
  for (const r of research) items.push({ ...seed(r.id, r.query, r.observedAt, "EBAY_PRODUCT_RESEARCH"), currency: r.currency, sellers: r.sellerCount, soldPerDay: r.totalSold !== null && r.periodDays && r.periodDays > 0 ? r.totalSold / r.periodDays : null, velocityBasis: r.periodDays ? `Query-level imported sales over ${r.periodDays} days; not exact-product sales` : null });
  for (const r of listings) items.push({ ...seed(r.id, r.title ?? r.sku ?? r.itemId ?? "Imported listing", r.observedAt, "SELLER_HUB"), category: r.categoryName, note: "RESEARCH REQUIRED — your own listing snapshot. Link supplier cost and period-specific sales before evaluating margin or velocity." });
  for (const r of trends) items.push({ ...seed(r.id, r.keyword, r.observedAt, "GOOGLE_TRENDS"), note: `RESEARCH REQUIRED — ${r.direction} relative search interest. Search interest is not sales or purchase demand.` });
  for (const r of captures) items.push({ ...seed(r.id, r.title ?? r.sourceDomain, r.observedAt, "BROWSER_OBSERVED"), href: "/companion", note: "RESEARCH REQUIRED — captured public listing. An asking price or displayed sold counter does not establish period-specific demand." });
  return items;
}
