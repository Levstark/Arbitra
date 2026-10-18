import "server-only";
import { getDb, type Db } from "@/lib/db/client";
import { summarizeProductCase, type ProductDecisionSummary } from "../analyst/product-case-service";
import { buildCase } from "@/lib/analyst/case";
import { EvidencePool } from "@/lib/analyst/provenance";
import { ANALYST_VERDICTS, reasonSubstance, type AnalystVerdict, type ProvenanceClass } from "@/lib/analyst/types";
import type { ConfidenceLevel } from "@/lib/intelligence/core";
import { buildMarketPulse, PULSE_SECTION_META, PULSE_SECTIONS, type PulseSection } from "@/lib/intelligence/market-pulse";
import type { SignalSeverity } from "@/lib/intelligence/observations";
import { listRuns } from "../agents/run-service";
import { listConversations } from "../analyst/conversation-service";
import { buildDossiers } from "../analyst/dossier-service";
import { loadCatalog, seasonalFor } from "../analyst/tools";
import { listCaptures } from "../companion/capture-service";
import { getOwnBusiness, listImports } from "../ingestion/import-service";
import { getPulseItems } from "../intelligence/intelligence-service";
import { loadSignals, loadUserSettings } from "../intelligence/observation-service";
import { lastSuccessByProvider } from "../external/observation-service";

/**
 * ARBITRA COMMAND CENTER — one read-only snapshot of the user's intelligence, assembled ONLY
 * from existing services (Phase 6 case files for verdict / confidence / provenance, Market
 * Pulse, signals, agent runs, analyst conversations, captures, imports, own-store data and the
 * UK calendar). Nothing is invented: a module with no data says so.
 */

const DAY = 86_400_000;
export const RADAR_LIMIT = 40;

export interface RadarPoint {
  productId: string;
  title: string;
  opportunity: number | null;
  confidence: number;
  verdict: AnalystVerdict;
  classification: string | null;
  isDemo: boolean;
  marginPct: number | null;
  soldData: boolean;
  /** Where demand comes from, in plain words (search-level research is not exact-product sales). */
  demandBasis: string;
  contradictions: number;
}

export interface StreamEvent {
  id: string;
  kind: "signal" | "agents" | "analyst" | "capture" | "import" | "analysis";
  at: string;
  title: string;
  detail: string;
  href: string | null;
  tone: "good" | "warn" | "bad" | "info" | "core" | "idle";
}

/** Market Pulse over the user's own products — streamed separately, never blocking the first viewport. */
export interface CommandMarket {
  total: number;
  sections: Array<{ section: PulseSection; title: string; description: string; count: number; top: Array<{ productId: string; title: string }> }>;
}

export interface CommandCenter {
  now: string;
  currency: string;
  portfolio: { products: number; inRadar: number; demo: number; watched: number };
  radar: RadarPoint[];
  verdictCounts: Record<AnalystVerdict, number>;
  decisions: Record<string, ProductDecisionSummary>;
  confidence: { average: number | null; buckets: Record<ConfidenceLevel, number> };
  evidence: { counts: Partial<Record<ProvenanceClass, number>>; total: number; independentShare: number | null; inferredShare: number | null; unavailable: number };
  signals: { counts7: Record<SignalSeverity, number>; total30: number; recent: Array<{ key: string; title: string; detail: string; severity: SignalSeverity; productId: string; productTitle: string; detectedAt: string; isDemo: boolean }> };
  risk: { flagged: Array<{ productId: string; title: string; verdict: AnalystVerdict; reason: string }>; warnings7: number };
  freshness: Array<{ key: string; label: string; at: string | null; href: string; note: string }>;
  agents: { runs: Array<{ id: string; objective: string; verdictLabel: string | null; status: string; auditStatus: string | null; agentsInvoked: number; agentsFailed: number; createdAt: string }>; last7: number };
  seasonal: Array<{ eventId: string; name: string; phase: string; lateEntryRisk: string; sellingStart: string; sellingEnd: string; daysRemaining: number; daysUntilSellingStart: number; fit: number }>;
  own: { hasData: boolean; currency: string; revenue: number | null; units: number | null; orders: number | null; period: { start: string; end: string } | null; units30: number | null; conversionPct: number | null; profitCoveragePct: number | null; stale: boolean } | null;
  stream: StreamEvent[];
}

const levelOf = (s: number): ConfidenceLevel => (s >= 85 ? "VERY_HIGH" : s >= 70 ? "HIGH" : s >= 50 ? "MEDIUM" : s >= 30 ? "LOW" : "INSUFFICIENT_DATA");
const iso = (d: Date | string | null | undefined) => (d ? (typeof d === "string" ? d : d.toISOString()) : null);
const maxIso = (xs: Array<string | null | undefined>) => xs.filter((x): x is string => Boolean(x)).sort().pop() ?? null;

export async function getCommandCenter(userId: string, opts: { db?: Db; now?: Date } = {}): Promise<CommandCenter> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const settingsPromise = loadUserSettings(db, userId);
  // External Intelligence is optional: no observations (or no table yet) simply shows "never".
  const [catalog, bundle, signals, runs, conversations, captures, imports, own, externalLast] = await Promise.all([
    loadCatalog(db, userId, now),
    buildDossiers(db, userId, { productIds: null, limit: RADAR_LIMIT, now }),
    loadSignals(db, userId, { sinceDays: 30, limit: 400 }),
    listRuns(userId, db, 8),
    listConversations(userId, db, 5),
    listCaptures(userId, { limit: 12 }, db),
    listImports(userId, 40, db),
    getOwnBusiness(userId, db, now),
    lastSuccessByProvider(db, userId).catch(() => ({}) as Awaited<ReturnType<typeof lastSuccessByProvider>>),
  ]);
  const settings = await settingsPromise;
  const titleOf = new Map(catalog.products.map((p) => [p.productId, p.title]));

  // ---- Phase 6 case files: verdict, analyst confidence, provenance ----
  const pool = new EvidencePool(now);
  const cases = bundle.dossiers.map((d) => buildCase(d, pool, { now, minMarginPct: settings.minMarginPct }));
  const radar: RadarPoint[] = cases.map((c) => ({
    productId: c.d.productId,
    title: c.d.title,
    opportunity: c.d.opportunity.score,
    confidence: c.confidence.score,
    verdict: c.verdict.code,
    classification: c.d.classification?.code ?? null,
    isDemo: c.d.isDemo,
    marginPct: c.d.profit.marginPct,
    soldData: !c.d.historicalSalesUnavailable,
    demandBasis: c.d.historicalSalesUnavailable ? "no sold data" : c.d.salesEvidence === "own_sales" ? "your own sales" : c.d.salesEvidence === "research" ? "search-level sold data" : c.d.salesEvidence === "estimated" ? "estimate only" : (c.d.market.competitorCount ?? 0) > 0 ? "sold data (matched)" : "sold data (similar items)",
    contradictions: c.contradictions.length,
  }));
  const verdictCounts = Object.fromEntries(ANALYST_VERDICTS.map((v) => [v, 0])) as Record<AnalystVerdict, number>;
  for (const p of radar) verdictCounts[p.verdict]++;
  const buckets: Record<ConfidenceLevel, number> = { VERY_HIGH: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INSUFFICIENT_DATA: 0 };
  for (const p of radar) buckets[levelOf(p.confidence)]++;
  const evidenceAll = pool.all();
  const counts: Partial<Record<ProvenanceClass, number>> = {};
  for (const e of evidenceAll) counts[e.provenance] = (counts[e.provenance] ?? 0) + 1;
  const usable = evidenceAll.filter((e) => e.provenance !== "UNAVAILABLE");
  const independent = usable.filter((e) => e.provenance !== "INFERRED" && e.provenance !== "DEMO").length;

  // ---- signals ----
  const since7 = now.getTime() - 7 * DAY;
  const counts7: Record<SignalSeverity, number> = { positive: 0, info: 0, warning: 0, critical: 0 } as Record<SignalSeverity, number>;
  for (const s of signals) if (Date.parse(s.detectedAt) >= since7) counts7[s.severity] = (counts7[s.severity] ?? 0) + 1;
  const recentSignals = [...signals].sort((a, b) => b.detectedAt.localeCompare(a.detectedAt)).slice(0, 8).map((s) => ({ key: s.key, title: s.title, detail: s.detail, severity: s.severity, productId: s.productId, productTitle: titleOf.get(s.productId) ?? "Product", detectedAt: s.detectedAt, isDemo: s.isDemo }));

  // ---- risk ----
  const flagged = cases
    .filter((c) => c.verdict.code === "AVOID" || c.verdict.code === "STRONG_AVOID")
    .map((c) => ({ productId: c.d.productId, title: c.d.title, verdict: c.verdict.code, reason: reasonSubstance(c.verdict.reasons[0]?.text ?? c.d.classification?.summary ?? "").slice(0, 140) }));

  // ---- data freshness (latest of each evidence source) ----
  const latestImport = (pred: (k: string) => boolean) => maxIso(imports.filter((i) => pred(i.kind)).map((i) => i.importedAt));
  const freshness = [
    { key: "analysis", label: "Marketplace analysis", at: maxIso(catalog.products.map((p) => p.analysedAt)), href: "/history", note: "Latest product analysis" },
    { key: "research", label: "eBay Product Research", at: latestImport((k) => k === "product_research"), href: "/data?tab=research", note: "Sold data you supplied" },
    { key: "supplier", label: "Supplier observations", at: maxIso([latestImport((k) => k === "supplier_products"), ...captures.filter((c) => c.pageType.includes("supplier") || c.payload.supplier).map((c) => c.capturedAt)]), href: "/data?tab=supplier", note: "Prices, stock, delivery" },
    { key: "trends", label: "Google Trends", at: latestImport((k) => k === "google_trends"), href: "/data?tab=trends", note: "Search interest — never sales" },
    { key: "sellerhub", label: "Seller Hub (your store)", at: maxIso([latestImport((k) => k.startsWith("seller_hub")), own?.period?.end ?? null]), href: "/data?tab=sellerhub", note: "OWN STORE VERIFIED, historical" },
    { key: "capture", label: "Browser captures", at: maxIso(captures.map((c) => c.capturedAt)), href: "/companion", note: "What you saw on a page" },
    { key: "external", label: "External intelligence", at: maxIso(Object.values(externalLast)), href: "/settings#external", note: "YouTube, news, register, FX — context, never sales" },
  ];

  // ---- seasonal windows (UK calendar; timing, never demand) ----
  const fitBy = new Map<string, number>();
  for (const d of bundle.dossiers) for (const id of d.seasonal?.eventIds ?? []) fitBy.set(id, (fitBy.get(id) ?? 0) + 1);
  const seasonal = seasonalFor(now, "NEXT_60")
    .filter((w) => w.phase !== "closed")
    .slice(0, 6)
    .map((w) => ({ eventId: w.eventId, name: w.name, phase: w.phase, lateEntryRisk: w.lateEntryRisk, sellingStart: w.sellingStart, sellingEnd: w.sellingEnd, daysRemaining: w.daysRemaining, daysUntilSellingStart: w.daysUntilSellingStart, fit: fitBy.get(w.eventId) ?? 0 }));

  // ---- own business ----
  const ownView = own
    ? {
        hasData: own.hasData,
        currency: own.currency,
        revenue: own.hasData ? own.totals.revenue : null,
        units: own.hasData ? own.totals.units : null,
        orders: own.hasData ? own.totals.orders : null,
        period: own.period ? { start: own.period.start, end: own.period.end } : null,
        units30: own.velocity?.units30 ?? null,
        conversionPct: own.conversion?.salesConversionPct ?? null,
        profitCoveragePct: own.hasData ? own.totals.profitCoveragePct : null,
        stale: Boolean(own.stale),
      }
    : null;

  // ---- intelligence stream (real events only, newest first) ----
  const stream: StreamEvent[] = [
    ...recentSignals.map((s): StreamEvent => ({ id: `sig-${s.key}`, kind: "signal", at: s.detectedAt, title: s.title, detail: s.productTitle, href: `/products/${s.productId}`, tone: s.severity === "critical" ? "bad" : s.severity === "warning" ? "warn" : s.severity === "positive" ? "good" : "info" })),
    ...runs.map((r): StreamEvent => ({ id: `run-${r.id}`, kind: "agents", at: r.createdAt, title: `ARBITRA CORE: ${r.verdictLabel ?? r.status}`, detail: `${r.objective} · ${r.agentsInvoked} agents${r.auditStatus ? ` · audit ${r.auditStatus}` : ""}`, href: `/agents?run=${r.id}`, tone: "core" })),
    ...conversations.map((c): StreamEvent => ({ id: `conv-${c.id}`, kind: "analyst", at: c.updatedAt, title: "AI Analyst conversation", detail: c.title, href: `/analyst?c=${c.id}`, tone: "info" })),
    ...captures.slice(0, 6).map((c): StreamEvent => ({ id: `cap-${c.id}`, kind: "capture", at: c.capturedAt, title: `Captured ${c.pageType.replace(/_/g, " ")} on ${c.sourceDomain}`, detail: c.pageTitle ?? c.sourceUrl, href: `/companion/captures/${c.id}`, tone: "idle" })),
    ...imports.slice(0, 6).map((i): StreamEvent => ({ id: `imp-${i.importId}`, kind: "import", at: i.importedAt, title: `Imported ${i.kindLabel}`, detail: `${i.rowsImported} row${i.rowsImported === 1 ? "" : "s"}${i.fileName ? ` · ${i.fileName}` : ""}`, href: "/data", tone: "idle" })),
    ...catalog.products.slice(0, 6).map((p): StreamEvent => ({ id: `ana-${p.productId}-${p.analysedAt}`, kind: "analysis", at: p.analysedAt, title: "Product analysed", detail: p.title, href: `/products/${p.productId}`, tone: "idle" })),
  ]
    .filter((e) => Number.isFinite(Date.parse(e.at)))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 18);

  return {
    now: now.toISOString(),
    currency: settings.currency,
    portfolio: { products: catalog.products.length, inRadar: radar.length, demo: catalog.products.filter((p) => p.isDemo).length, watched: bundle.dossiers.filter((d) => d.watched).length },
    radar,
    verdictCounts,
    decisions: Object.fromEntries(cases.map(c => [c.d.productId, summarizeProductCase(c)])),
    confidence: { average: radar.length ? Math.round(radar.reduce((s, p) => s + p.confidence, 0) / radar.length) : null, buckets },
    evidence: { counts, total: evidenceAll.length, independentShare: usable.length ? Math.round((independent / usable.length) * 100) : null, inferredShare: usable.length ? Math.round((usable.filter((e) => e.provenance === "INFERRED").length / usable.length) * 100) : null, unavailable: counts.UNAVAILABLE ?? 0 },
    signals: { counts7, total30: signals.length, recent: recentSignals },
    risk: { flagged, warnings7: (counts7.warning ?? 0) + (counts7.critical ?? 0) },
    freshness: freshness.map((f) => ({ ...f, at: iso(f.at) })),
    agents: { runs: runs.map((r) => ({ id: r.id, objective: r.objective, verdictLabel: r.verdictLabel, status: r.status, auditStatus: r.auditStatus, agentsInvoked: r.agentsInvoked, agentsFailed: r.agentsFailed, createdAt: r.createdAt })), last7: runs.filter((r) => Date.parse(r.createdAt) >= since7).length },
    seasonal,
    own: ownView,
    stream,
  };
}

export async function getCommandMarket(userId: string, opts: { db?: Db; now?: Date } = {}): Promise<CommandMarket> {
  const db = opts.db ?? (await getDb());
  const now = opts.now ?? new Date();
  const pulse = buildMarketPulse(await getPulseItems(userId, db, now), {}, now);
  return {
    total: pulse.total,
    sections: PULSE_SECTIONS.map((section) => ({
      section,
      title: PULSE_SECTION_META[section].title,
      description: PULSE_SECTION_META[section].description,
      count: pulse.sectionTotals[section],
      top: pulse.sections[section].slice(0, 3).map((e) => ({ productId: e.item.productId, title: e.item.title })),
    })),
  };
}
