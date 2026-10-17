import { emptyDraft, keyFacts, st, type Draft, type ProductCase } from "@/lib/analyst/case";
import { formatDay } from "@/lib/domain/format";
import { analystConfidence } from "@/lib/analyst/confidence";
import { listingAnswer } from "@/lib/analyst/compose-listing";
import { portfolioAnswer } from "@/lib/analyst/compose-portfolio";
import { productAnswer } from "@/lib/analyst/compose-product";
import { compareSellersAnswer, ownBusinessAnswer, sellerAnswer, sellerEvidence, sellerVsMeAnswer } from "@/lib/analyst/compose-seller";
import { CROSS_THRESHOLDS } from "@/lib/analyst/cross";
import { DECISION_LABELS, decisionFromClassification, evidenceStrength, STRENGTH_CONFIDENCE_CAP } from "@/lib/analyst/decision";
import type { AnalystData } from "@/lib/analyst/data";
import { SALE_BASIS_LABEL, salesEvidenceText, type ProductDossier } from "@/lib/analyst/dossier";
import type { AnalystIntent, AnswerTable, Contradiction, EvidenceRef, Statement } from "@/lib/analyst/types";
import { money, num, pct, score } from "@/lib/analyst/provenance";
import type { AgentContext, AgentDefinition, AgentOutput } from "./context";
import type { AgentClaim, AgentStance, AgentSubject, AgentTask, SpecialistRole } from "./types";
import { currencyMismatch, externalEvidenceId, externalStatements, itemsFor, type ExternalBrief, type ExternalStatements } from "@/lib/external/evidence";

/**
 * The specialist agents (pure, deterministic). Each one looks at the user's own evidence from
 * ONE angle and returns a structured verdict, findings with evidence ids, checkable claims for
 * the Evidence Auditor, risks, missing evidence, assumptions and a suggested next action.
 *
 * They REUSE Phase 6: product case files (opportunity, classification, cross-analysis,
 * confidence), the profit / risk / listing / seller / own-store / portfolio answer builders and
 * the evidence pool. No agent invents data: anything missing is reported as missing.
 */

type Claim = AgentOutput["claims"][number];

/**
 * External Intelligence for one product: statements + checkable claims built from the user's
 * STORED external observations (agents never call a provider). Context only — none of it can
 * raise a verdict; the Evidence Auditor checks every claim and statement that cites it.
 */
function externalFor(ctx: AgentContext, d: ProductDossier, ext: ExternalBrief | null, settingsCurrency: string): { st: ExternalStatements; claims: Claim[]; companyRisk: boolean; currencyMismatch: string | null } {
  const items = itemsFor(ext, d.productId, true);
  const cm = currencyMismatch(d, settingsCurrency);
  const mismatch = cm?.pair ?? null;
  const stmts = externalStatements(ctx.pool, items, { subject: d.title, supplierCurrency: cm?.from ?? null, currency: cm?.to ?? null });
  const claims: Claim[] = [];
  const pick = (provider: string, metric: string) => items.find((i) => i.provider === provider && i.metric === metric && i.productId === d.productId) ?? null;
  const yt = pick("youtube", "recent_video_count");
  if (yt && typeof yt.rawValue === "number") claims.push({ kind: "social_interest", text: `${yt.rawValue} recent relevant YouTube videos for “${yt.query}” — social interest, never sales.`, value: yt.rawValue, evidenceIds: [externalEvidenceId(yt)], subjectId: d.productId });
  const news = pick("gdelt", "article_count");
  if (news && typeof news.rawValue === "number") claims.push({ kind: "news_event", text: `${news.rawValue} distinct news articles mention “${news.query}” — attention, not demand.`, value: news.rawValue, evidenceIds: [externalEvidenceId(news)], subjectId: d.productId });
  const co = pick("companies_house", "company_status");
  if (co && typeof co.rawValue === "string") claims.push({ kind: "company_registration", text: `“${String(co.details.companyName ?? co.query)}” is ${co.rawValue} on the Companies House register.`, value: co.rawValue, evidenceIds: [externalEvidenceId(co)], subjectId: d.productId });
  const fx = mismatch ? items.find((i) => i.provider === "fx" && i.query === mismatch) : null;
  if (fx && typeof fx.rawValue === "number") claims.push({ kind: "fx_rate", text: `Reference rate ${fx.query}: ${fx.rawValue}.`, value: fx.rawValue, evidenceIds: [externalEvidenceId(fx)], subjectId: d.productId });
  const filings = pick("companies_house", "filings_overdue");
  const companyRisk = Boolean((co && typeof co.rawValue === "string" && co.rawValue !== "active") || (filings && typeof filings.rawValue === "string" && filings.rawValue !== "none"));
  return { st: stmts, claims, companyRisk, currencyMismatch: mismatch };
}

export const SHORTLIST_MAX = 5;
const T = CROSS_THRESHOLDS;
const ids = (...xs: Array<string | null | undefined | string[]>) => xs.flat().filter((x): x is string => Boolean(x));
const dedupe = (xs: Statement[]) => xs.filter((s, i) => s.text && xs.findIndex((y) => y.text === s.text) === i);
const prefixed = (title: string, many: boolean) => (s: Statement): Statement => (many ? { ...s, text: `${title} — ${s.text}` } : s);
const isCalendar = (e: EvidenceRef) => e.kind === "calendar" && e.freshness === "TIMELESS";

/** Share (0–1) of usable evidence that is derived by Arbitra (calendar dates don't count as inferred). */
export function inferredShareOf(evidence: EvidenceRef[]): number {
  const usable = evidence.filter((e) => e.provenance !== "UNAVAILABLE");
  if (!usable.length) return 1;
  return Math.round((usable.filter((e) => (e.provenance === "INFERRED" || e.provenance === "DEMO") && !isCalendar(e)).length / usable.length) * 100) / 100;
}

function productSubject(
  ctx: AgentContext,
  d: ProductDossier,
  verdict: string | null,
  stance: AgentStance,
  note: string,
  evidenceIds: string[],
  opts: { missing?: string[]; contradictions?: number; blocking?: boolean } = {},
): AgentSubject {
  const cited = [...new Set(evidenceIds)].filter((id) => ctx.pool.has(id));
  const ev = ctx.pool.cited(cited);
  const conf = analystConfidence({ evidence: ev, contradictions: opts.contradictions ?? 0, missingCritical: opts.missing ?? [], now: ctx.now, isDemo: d.isDemo });
  // the same evidence-scope cap as the product's own decision — no specialist is surer than the evidence allows
  const cap = STRENGTH_CONFIDENCE_CAP[evidenceStrength(d, ctx.now).strength];
  return { kind: "product", id: d.productId, title: d.title, verdict, stance, confidence: Math.min(conf.score, cap), note, evidenceIds: cited, inferredShare: inferredShareOf(ev), ...(opts.blocking ? { blocking: true } : {}) };
}

/** One overall verdict/stance/headline from per-subject judgements. */
function summarise(subjects: AgentSubject[], none: string, single?: (s: AgentSubject) => string): Pick<AgentOutput, "verdict" | "stance" | "headline"> {
  if (!subjects.length) return { verdict: null, stance: "insufficient", headline: none };
  if (subjects.length === 1) {
    const s = subjects[0];
    return { verdict: s.verdict, stance: s.stance, headline: single ? single(s) : `${s.title}: ${s.verdict ?? "no verdict"} — ${s.note}` };
  }
  const counts = new Map<string, number>();
  for (const s of subjects) counts.set(s.verdict ?? "NO VERDICT", (counts.get(s.verdict ?? "NO VERDICT") ?? 0) + 1);
  const verdict = [...counts.entries()].map(([v, n]) => `${n} ${v}`).join(" · ");
  return { verdict, stance: "info", headline: `${subjects.length} products assessed: ${verdict}` };
}

function base(): Omit<AgentOutput, "verdict" | "stance" | "headline"> {
  return { subjects: [], findings: [], claims: [], risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null };
}

function tableStatements(t: AnswerTable, limit = 8): Statement[] {
  return t.rows.slice(0, limit).map((r) => st(`${t.title} — ${r.label}: ${r.cells.map((c) => c.display).join(" · ")}`, r.cells.map((c) => c.evidenceId)));
}

/** Reuse a Phase 6 answer builder: run it against this agent's data view and keep its statements. */
function draftFor(build: (draft: Draft) => void): Draft {
  const draft = emptyDraft();
  build(draft);
  return draft;
}

/** Lead-agent shortlist from the Phase 6 portfolio handler for this intent (same list the analyst would give). */
function portfolioShortlist(ctx: AgentContext, data: AnalystData, intent: AnalystIntent): { draft: Draft; productIds: string[] } {
  const draft = draftFor((dr) => portfolioAnswer({ ...ctx.plan, intent, productIds: [] }, data, ctx.pool, dr));
  // "closest but not qualifying" items stay in the findings — only real candidates go to the next wave
  const items = intent === "TOP_OPPORTUNITIES" ? draft.items.filter((i) => i.verdict === "STRONG_SELL" || i.verdict === "SELL" || i.verdict === "WATCH") : draft.items;
  const productIds = [...new Set(items.map((i) => i.productId).filter((x): x is string => Boolean(x)))].slice(0, SHORTLIST_MAX);
  return { draft, productIds };
}

function shortlistOutput(ctx: AgentContext, task: AgentTask, draft: Draft, productIds: string[], judge: (d: ProductDossier) => { subject: AgentSubject; claims: Claim[] }, label: string): AgentOutput {
  const data = ctx.data(["getProductIntelligence"]);
  const out = base();
  for (const id of productIds) {
    const d = data.dossiers.find((x) => x.productId === id);
    if (!d) continue;
    const j = judge(d);
    out.subjects.push(j.subject);
    out.claims.push(...j.claims);
  }
  out.shortlist = productIds;
  out.findings = dedupe([st(`Reviewed ${data.dossiers.length} of your analysed products${data.portfolioSize > data.dossiers.length ? ` (of ${data.portfolioSize})` : ""}; shortlisted ${productIds.length} for the other specialists.`, out.subjects.flatMap((s) => s.evidenceIds.slice(0, 1))), ...draft.why, ...draft.opportunity, ...draft.tables.flatMap((t) => tableStatements(t, 6))]).slice(0, 12);
  out.risks = dedupe(draft.risks).slice(0, 8);
  out.missing = dedupe([...draft.missing, ...draft.unavailable]).slice(0, 8);
  out.assumptions = draft.assumptions;
  out.nextAction = draft.next[0] ?? null;
  const summary = productIds.length ? `${label}: shortlisted ${productIds.length} — ${out.subjects.map((s) => `${s.title} (${s.verdict})`).slice(0, 3).join(", ")}` : `${label}: no product qualifies on the current evidence — ${draft.headline || "nothing to shortlist"}`;
  return { ...out, verdict: productIds.length ? `${productIds.length} SHORTLISTED` : "NONE QUALIFY", stance: productIds.length ? "info" : "insufficient", headline: summary };
}

// ===========================================================================
// PRODUCT HUNTER — opportunity, classification, sold-data demand
// ===========================================================================

function hunterJudge(ctx: AgentContext, d: ProductDossier): { subject: AgentSubject; claims: Claim[]; findings: Statement[]; missing: Statement[] } {
  const c = ctx.caseFor(d);
  const cls = d.classification?.code ?? null;
  const opp = d.opportunity.score;
  const soldDemand = d.salesEvidence === "own_sales" || d.salesEvidence === "research" || d.salesEvidence === "real";
  let verdict: string;
  // strong only on product-level evidence (own sales / matched sold data), never on query-level research
  if (cls === "SELL") verdict = opp !== null && opp >= 75 && soldDemand && c.strength?.strength === "STRONG" ? "STRONG SELL" : "SELL";
  else if (cls === "INVESTIGATE") verdict = "WATCH";
  else if (cls === "AVOID" || cls === "HIGH_RISK") verdict = "AVOID";
  else verdict = "RESEARCH MORE";
  let note = `opportunity ${score(opp)}, scores point to ${d.classification ? DECISION_LABELS[decisionFromClassification(d.classification.code)] : "no decision yet"}, demand from ${d.historicalSalesUnavailable ? "no sold data (HISTORICAL SALES DATA UNAVAILABLE)" : salesEvidenceText(d.salesEvidence)}`;
  if (d.isDemo && (verdict === "SELL" || verdict === "STRONG SELL")) {
    verdict = "WATCH";
    note += " — DEMO data, so never a real SELL";
  }
  const stance: AgentStance = verdict === "SELL" || verdict === "STRONG SELL" ? "positive" : verdict === "WATCH" ? "caution" : verdict === "AVOID" ? "negative" : "insufficient";
  const ev = ids(c.ids.opportunity, c.ids.classification, c.ids.salesAvailability, c.ids.demand, c.ids.researchSellThrough, c.ids.researchAvgSold, c.ids.researchTotalSold, c.ids.ownUnits, c.ids.ownUnits30);
  const missing = d.historicalSalesUnavailable ? ["Sold-data evidence for demand"] : [];
  const claims: Claim[] = [{ kind: "demand", text: d.scores.demand.score === null ? "Demand isn't scored — no sold data." : `Demand ${d.scores.demand.score}/100 from ${salesEvidenceText(d.salesEvidence)}.`, value: d.scores.demand.score, evidenceIds: ids(c.ids.salesAvailability, c.ids.demand), subjectId: d.productId }];
  const r = d.evidence?.research;
  if (r?.avgSoldPrice != null && c.ids.researchAvgSold) claims.push({ kind: "sold_price", text: `Average sold price ${money(r.avgSoldPrice, r.currency)} (eBay Product Research you imported).`, value: r.avgSoldPrice, evidenceIds: [c.ids.researchAvgSold], subjectId: d.productId });
  if (r?.totalSold != null && c.ids.researchTotalSold) claims.push({ kind: "sales_volume", text: `${num(r.totalSold)} sold for “${r.query}” as reported by eBay Product Research (may include similar items).`, value: r.totalSold, evidenceIds: [c.ids.researchTotalSold], subjectId: d.productId });
  const own = d.evidence?.ownSales;
  if (own && c.ids.ownUnits) claims.push({ kind: "sales_volume", text: `You sold ${num(own.unitsTotal)} (your Seller Hub orders).`, value: own.unitsTotal, evidenceIds: [c.ids.ownUnits], subjectId: d.productId });
  (d.evidence?.indicators ?? []).slice(0, 4).forEach((i, n) => {
    if (c.ids.indicators[n]) claims.push({ kind: "indicator", text: `Page showed “${i.text}” (text only — not a sales figure).`, value: i.text, evidenceIds: [c.ids.indicators[n]], subjectId: d.productId });
  });
  const facts = keyFacts(c).filter((s) => /^(Demand|eBay Product Research|Your own store|Visible on the page)/.test(s.text));
  const findings = [st(`Opportunity ${score(opp)}`, [c.ids.opportunity]), ...(d.classification ? [st(`What the scores say: ${d.classification.summary}`, [c.ids.classification])] : []), ...facts];
  return {
    subject: productSubject(ctx, d, verdict, stance, note, ev, { missing, contradictions: 0 }),
    claims,
    findings,
    missing: missing.map((m) => st(`${m} — unavailable.`, [c.ids.salesAvailability], "warning")),
  };
}

const PRODUCT_HUNTER: AgentDefinition = {
  role: "PRODUCT_HUNTER",
  critical: true,
  policy: { role: "PRODUCT_HUNTER", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getProductIntelligence", "searchProducts", "getMarketPulse", "getImportedEvidence", "getSignals", "getWatchlist", "getSeasonalOpportunities", "getExternalEvidence"] },
  run(ctx, task) {
    if (task.mode === "shortlist") {
      ctx.use("compare");
      const data = ctx.data(["searchProducts", "getMarketPulse", "getSignals", "getWatchlist", "getSeasonalOpportunities"]);
      const { draft, productIds } = portfolioShortlist(ctx, data, task.intent);
      return shortlistOutput(ctx, task, draft, productIds, (d) => hunterJudge(ctx, d), "PRODUCT HUNTER");
    }
    const out = base();
    const products = ctx.products();
    const ext = ctx.data(["getImportedEvidence", "getSignals", "getExternalEvidence"]).external;
    const many = products.length > 1;
    for (const d of products) {
      const j = hunterJudge(ctx, d);
      out.subjects.push(j.subject);
      out.claims.push(...j.claims);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.missing.push(...j.missing.map(prefixed(d.title, many)));
      // social interest is context for the hunt — it never changes the verdict
      const x = externalFor(ctx, d, ext, ctx.settings.currency);
      out.findings.push(...x.st.context.filter((t) => t.text.startsWith("YouTube")).map(prefixed(d.title, many)));
      out.claims.push(...x.claims.filter((c) => c.kind === "social_interest"));
    }
    const first = out.subjects[0];
    if (first) {
      const c = ctx.caseFor(products[0]);
      out.nextAction = products[0].historicalSalesUnavailable
        ? st("Import eBay Product Research for this product's search (Data Inbox → Product Research) so demand rests on sold data.", [c.ids.salesAvailability], "warning")
        : first.stance === "positive"
          ? st("If Profit and Risk agree, validate demand for YOUR listing with a small test and then import your Seller Hub sales.", [c.ids.opportunity])
          : st("Keep it under review until the opportunity evidence improves.", [c.ids.opportunity]);
    }
    out.assumptions.push("Opportunity and classification come from Arbitra's stored analysis; review counts, Google Trends, YouTube social interest and page indicators are never treated as sales.");
    return { ...out, ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// MARKET ANALYST — demand × competition, momentum, search interest, asking prices
// ===========================================================================

function marketJudge(ctx: AgentContext, d: ProductDossier) {
  const c = ctx.caseFor(d);
  const demand = d.scores.demand.score;
  const comp = d.scores.competition.score;
  const dominant = d.market.topSellerShare !== null && d.market.topSellerShare >= T.dominantShare;
  const interestVsResearch = c.contradictions.find((x) => x.key === "interest_research");
  let verdict: string;
  let stance: AgentStance;
  let note: string;
  if (demand === null) {
    verdict = "UNKNOWN";
    stance = "insufficient";
    note = "demand isn't evidenced by sold data, so demand can't be weighed against competition";
  } else if (comp === null) {
    verdict = "UNKNOWN";
    stance = "insufficient";
    note = `demand ${demand}/100 but competition isn't measured`;
  } else {
    const hiD = demand >= T.high, loD = demand <= T.low, hiC = comp >= T.high, loC = comp <= T.low;
    verdict = hiD && loC ? "FAVOURABLE" : loD && hiC ? "UNFAVOURABLE" : "MIXED";
    note = `demand ${demand}/100 against competition ${comp}/100`;
    if (verdict === "FAVOURABLE" && (dominant || interestVsResearch)) {
      verdict = "MIXED";
      note += dominant ? `, but one seller holds ${Math.round((d.market.topSellerShare ?? 0) * 100)}% of matched listings` : ", but search interest and eBay sold data disagree";
    }
    stance = verdict === "FAVOURABLE" ? "positive" : verdict === "UNFAVOURABLE" ? "negative" : "caution";
  }
  const ev = ids(c.ids.demand, c.ids.competition, c.ids.uniqueSellers, c.ids.researchSellers, c.ids.researchSellThrough, c.ids.topSellerShare, c.ids.trend, c.ids.marketMedian, c.ids.salesAvailability);
  const keys = new Set(["demand_competition", "competition_sellers", "interest_research", "momentum_season", "interest_conversion"]);
  const findings: Statement[] = c.cross.filter((f) => keys.has(f.key)).map((f) => ({ text: `${f.title}: ${f.text}`, evidenceIds: f.evidenceIds, tone: f.stance === "supports" ? "positive" : f.stance === "neutral" || f.stance === "unknown" ? "neutral" : "warning" }));
  if (d.market.medianPrice !== null && c.ids.marketMedian) findings.push(st(`Competitor median ASKING price ${money(d.market.medianPrice, d.currency)} incl. postage (matched listings — not sold prices).`, [c.ids.marketMedian]));
  if (d.evidence?.trend && c.ids.trend) findings.push(st(`Google Trends “${d.evidence.trend.keyword}”: ${d.evidence.trend.direction} — relative search interest, never sales.`, [c.ids.trend]));
  if (d.scores.momentum.score !== null) findings.push(st(`Momentum ${d.scores.momentum.score}/100${d.scores.momentum.summary ? ` — ${d.scores.momentum.summary}` : ""}`, [c.ids.momentum]));
  const claims: Claim[] = [];
  if (demand !== null) claims.push({ kind: "demand", text: `Demand ${demand}/100.`, value: demand, evidenceIds: ids(c.ids.demand, c.ids.salesAvailability), subjectId: d.productId });
  const sellersId = c.ids.uniqueSellers ?? c.ids.researchSellers;
  const sellers = d.market.uniqueSellers ?? d.evidence?.research?.sellerCount ?? null;
  if (sellers !== null && sellersId) claims.push({ kind: "competition", text: `${sellers} competing sellers.`, value: sellers, evidenceIds: [sellersId], subjectId: d.productId });
  if (d.market.medianPrice !== null && c.ids.marketMedian) claims.push({ kind: "asking_price", text: `Median asking price ${money(d.market.medianPrice, d.currency)}.`, value: d.market.medianPrice, evidenceIds: [c.ids.marketMedian], subjectId: d.productId });
  if (d.evidence?.trend && c.ids.trend) claims.push({ kind: "search_interest", text: `Search interest ${d.evidence.trend.direction}.`, value: d.evidence.trend.direction, evidenceIds: [c.ids.trend], subjectId: d.productId });
  const missing: Statement[] = [];
  if (comp === null && sellers === null) missing.push(st("Competition — no matched listings or research seller count.", [], "warning"));
  if (demand === null) missing.push(st("Sold-data demand — HISTORICAL SALES DATA UNAVAILABLE.", [c.ids.salesAvailability], "warning"));
  const contradictions: Contradiction[] = c.contradictions.filter((x) => x.key === "interest_research" || x.key === "interest_conversion");
  return { subject: productSubject(ctx, d, verdict, stance, note, ev, { contradictions: contradictions.length, missing: missing.map((m) => m.text) }), findings, claims, missing, contradictions };
}

const MARKET_ANALYST: AgentDefinition = {
  role: "MARKET_ANALYST",
  critical: false,
  policy: { role: "MARKET_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getProductIntelligence", "getMarketPulse", "getImportedEvidence", "getBrowserEvidence", "searchProducts", "getExternalEvidence"] },
  run(ctx) {
    const out = base();
    const products = ctx.products();
    const ext = ctx.data(["getMarketPulse", "getImportedEvidence", "getExternalEvidence"]).external;
    const many = products.length > 1;
    for (const d of products) {
      const j = marketJudge(ctx, d);
      out.subjects.push(j.subject);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.claims.push(...j.claims);
      out.missing.push(...j.missing.map(prefixed(d.title, many)));
      out.contradictions.push(...j.contradictions);
      // external context: YouTube social interest + GDELT news attention (never demand)
      const x = externalFor(ctx, d, ext, ctx.settings.currency);
      out.findings.push(...x.st.context.map(prefixed(d.title, many)));
      out.risks.push(...x.st.risks.filter((t) => t.text.includes("news article")).map(prefixed(d.title, many)));
      out.claims.push(...x.claims.filter((c) => c.kind === "social_interest" || c.kind === "news_event"));
    }
    out.assumptions.push("Competitor prices are ASKING prices of listings, never sold prices; Google Trends is relative search interest, never sales; YouTube views and news volume are attention, never demand.");
    if (products[0]) {
      const c = ctx.caseFor(products[0]);
      out.nextAction = out.subjects[0]?.stance === "insufficient" ? st("Import eBay Product Research (sold data and seller count) for this search so demand can be weighed against competition.", [c.ids.salesAvailability], "warning") : out.subjects[0]?.verdict === "MIXED" ? st("Look for a price, delivery or listing advantage before entering — the market isn't clearly favourable.", ids(c.ids.competition, c.ids.uniqueSellers)) : null;
    }
    return { ...out, ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// PROFIT ANALYST — margin, net / risk-adjusted profit, sold vs asking basis
// ===========================================================================

function profitJudge(ctx: AgentContext, d: ProductDossier, data: AnalystData) {
  const c = ctx.caseFor(d);
  const p = d.profit;
  const min = data.minMarginPct;
  const asking = p.salePriceBasis === "market_asking" || p.salePriceBasis === "listing_asking";
  let verdict: string;
  let stance: AgentStance;
  let note: string;
  if (p.marginPct === null) {
    verdict = "UNKNOWN";
    stance = "insufficient";
    note = `profit can't be calculated — missing ${p.missing.join(", ") || "supplier or selling price"}`;
  } else if ((p.netProfit !== null && p.netProfit <= 0) || p.marginPct < min || p.meetsMinProfit === false) {
    verdict = "WEAK";
    stance = "negative";
    note = `estimated margin ${pct(p.marginPct)} (net ${money(p.netProfit, d.currency)}) is below your ${min}% minimum or minimum profit`;
  } else {
    const strong = p.marginPct >= Math.max(30, min * 1.5) && !asking && !d.isDemo;
    verdict = strong ? "STRONG" : "ADEQUATE";
    stance = asking ? "caution" : "positive";
    note = `estimated ${pct(p.marginPct)} margin, net ${money(p.netProfit, d.currency)} per sale${asking ? " — but the selling price is an ASKING price, not a sold price" : p.salePriceBasis === "research_sold" ? " from an average SOLD price" : p.salePriceBasis === "observed_sold" ? " from matched eBay SOLD prices" : ""}`;
  }
  const ev = ids(c.ids.netProfit, c.ids.margin, c.ids.supplierPrice, c.ids.salePrice, c.ids.riskAdjusted, c.ids.minViable, c.ids.researchAvgSold);
  const draft = draftFor((dr) => productAnswer({ ...ctx.plan, intent: "PROFIT_ANALYSIS", productIds: [d.productId] }, data, ctx.pool, dr));
  const findings: Statement[] = [];
  if (p.marginPct !== null) findings.push(st(`Estimated net profit ${money(p.netProfit, d.currency)} per sale (${pct(p.marginPct)} margin, ROI ${pct(p.roiPct)}) from supplier ${money(p.supplierPrice, d.currency)} and selling price ${money(p.salePrice, d.currency)}.`, ids(c.ids.netProfit, c.ids.margin, c.ids.supplierPrice, c.ids.salePrice)));
  if (p.salePrice !== null) findings.push(st(`Selling price used: ${money(p.salePrice, d.currency)} — ${SALE_BASIS_LABEL[p.salePriceBasis]}${asking ? " (asking prices — real sale prices may be lower)" : ""}.`, ids(c.ids.salePrice, c.ids.researchAvgSold), asking ? "warning" : "neutral"));
  if (p.riskAdjusted !== null) findings.push(st(`Risk-adjusted profit ${money(p.riskAdjusted, d.currency)} after your return reserve; minimum viable price ${money(p.minViable, d.currency)}.`, ids(c.ids.riskAdjusted, c.ids.minViable)));
  findings.push(...draft.why);
  const claims: Claim[] = [];
  if (p.marginPct !== null && c.ids.margin) claims.push({ kind: "margin", text: `Estimated margin ${pct(p.marginPct)}.`, value: p.marginPct, evidenceIds: [c.ids.margin], subjectId: d.productId });
  if (p.salePrice !== null && c.ids.salePrice) {
    if (p.salePriceBasis === "research_sold" || p.salePriceBasis === "observed_sold") claims.push({ kind: "sold_price", text: p.salePriceBasis === "observed_sold" ? `Selling price ${money(p.salePrice, d.currency)} is the median SOLD price of matched eBay sales.` : `Selling price ${money(p.salePrice, d.currency)} is an average SOLD price.`, value: p.salePrice, evidenceIds: ids(c.ids.salePrice, c.ids.researchAvgSold), subjectId: d.productId });
    else if (asking) claims.push({ kind: "asking_price", text: `Selling price ${money(p.salePrice, d.currency)} is an asking price.`, value: p.salePrice, evidenceIds: [c.ids.salePrice], subjectId: d.productId });
  }
  const missing = p.missing.map((m) => st(`${m} — unavailable.`, [], "warning"));
  return { subject: productSubject(ctx, d, verdict, stance, note, ev, { missing: p.missing }), findings, claims, missing, risks: draft.risks, assumptions: draft.assumptions };
}

const PROFIT_ANALYST: AgentDefinition = {
  role: "PROFIT_ANALYST",
  critical: true,
  policy: { role: "PROFIT_ANALYST", capabilities: ["analyse", "calculate", "compare", "read_evidence", "recommend"], tools: ["getProductIntelligence", "getProfitAnalysis", "getImportedEvidence", "getBrowserEvidence", "searchProducts", "getSignals", "getExternalEvidence"] },
  run(ctx, task) {
    ctx.use("calculate");
    if (task.mode === "shortlist") {
      const data = ctx.data(["searchProducts", "getProfitAnalysis", "getSignals", "getImportedEvidence"]);
      const { draft, productIds } = portfolioShortlist(ctx, data, task.intent);
      return shortlistOutput(ctx, task, draft, productIds, (d) => profitJudge(ctx, d, data), "PROFIT ANALYST");
    }
    const out = base();
    const products = ctx.products();
    const data = ctx.data(["getProductIntelligence", "getProfitAnalysis", "getImportedEvidence", "getExternalEvidence"]);
    const many = products.length > 1;
    for (const d of products) {
      const j = profitJudge(ctx, d, data);
      // supplier price in another currency: the profit maths assumes your currency, so it can only be
      // trusted with a reference FX rate — and even then it's a caution, never a better verdict
      const x = externalFor(ctx, d, data.external, ctx.settings.currency);
      if (x.currencyMismatch) {
        const subj = j.subject;
        if (subj.stance === "positive") {
          subj.stance = "caution";
          subj.note = `${subj.note} — but the supplier price was captured in ${x.currencyMismatch.split("→")[0]} while the product sells in ${x.currencyMismatch.split("→")[1]}`;
        }
        out.risks.push(st(`The supplier price was captured in ${x.currencyMismatch.split("→")[0]} but the profit maths treats it as ${x.currencyMismatch.split("→")[1]} — the margin is only indicative until the cost is converted.`, ids(ctx.caseFor(d).ids.supplierPrice), "warning"));
        out.findings.push(...x.st.profit.map(prefixed(d.title, many)));
        out.missing.push(...x.st.missing.map(prefixed(d.title, many)));
        out.claims.push(...x.claims.filter((c) => c.kind === "fx_rate"));
      }
      out.subjects.push(j.subject);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.claims.push(...j.claims);
      out.missing.push(...j.missing.map(prefixed(d.title, many)));
      out.risks.push(...j.risks.map(prefixed(d.title, many)));
      out.assumptions.push(...j.assumptions);
    }
    out.assumptions.push("What-if calculations from stored prices and your fee settings — not a forecast.");
    if (products[0]) {
      const c = ctx.caseFor(products[0]);
      const p = products[0].profit;
      out.nextAction = p.marginPct === null ? st("Capture the supplier page and import eBay Product Research (sold prices) so the margin can be calculated.", ids(c.ids.supplierPrice, c.ids.salePrice), "warning") : p.salePriceBasis !== "research_sold" && p.salePriceBasis !== "observed_sold" && p.salePriceBasis !== "target" ? st("Confirm the margin against an average SOLD price (eBay Product Research) — it currently rests on asking prices.", [c.ids.salePrice], "warning") : st(`Don't list below the minimum viable price ${money(p.minViable, products[0].currency)}.`, [c.ids.minViable]);
    }
    return { ...out, findings: dedupe(out.findings), risks: dedupe(out.risks), assumptions: [...new Set(out.assumptions)], ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// RISK ANALYST — classification risk, product checks, supplier stability, reviews
// ===========================================================================

const RISK_DIMENSIONS = new Set(["compliance", "product", "supplier", "logistics"]);
const RISK_CROSS = new Set(["risk_profit", "delivery_trust", "price_delivery", "ratings_complaints", "demand_reviews"]);

function riskJudge(ctx: AgentContext, d: ProductDossier, data: AnalystData) {
  const c = ctx.caseFor(d);
  const cls = d.classification;
  const sup = d.evidence?.supplier ?? null;
  const riskScore = d.scores.risk.score;
  const concerns = (cls?.concerns ?? []).map((x, i) => ({ x, id: c.ids.concerns[i] })).filter((y) => RISK_DIMENSIONS.has(y.x.dimension));
  const severe = concerns.some((y) => y.x.severity === 3 && (y.x.dimension === "compliance" || y.x.dimension === "product")) || d.productRisks.some((r) => r.severity === 3);
  const stockOut = d.signals.filter((s) => s.type === "STOCK_OUT" && (!sup || sup.stockStatus !== "in_stock" || Date.parse(s.detectedAt) > Date.parse(sup.observedAt)));
  const priceUp = d.signals.filter((s) => s.type === "SUPPLIER_PRICE_INCREASE" && (s.severity === "warning" || s.severity === "critical"));
  const supplierUnstable = sup?.stockStatus === "out_of_stock" || sup?.stockStatus === "low_stock";
  const crossWarn = c.cross.filter((f) => RISK_CROSS.has(f.key) && (f.stance === "warns" || f.stance === "contradiction"));
  const moderate = (riskScore !== null && riskScore >= T.riskHigh) || concerns.some((y) => y.x.severity >= 2) || d.productRisks.some((r) => r.severity >= 2) || crossWarn.length > 0;
  let verdict: string;
  let stance: AgentStance;
  let note: string;
  let blocking = false;
  if (cls?.code === "HIGH_RISK" || severe) {
    verdict = "BLOCK";
    stance = "negative";
    blocking = true;
    note = cls?.code === "HIGH_RISK" ? `classified HIGH RISK — ${cls.summary}` : "a serious (severity 3) safety, compliance or IP check";
  } else if (supplierUnstable || stockOut.length || priceUp.length) {
    verdict = "HOLD";
    stance = "hold";
    note = supplierUnstable ? `supplier instability — latest capture shows ${sup!.stockStatus.replace(/_/g, " ")} at ${sup!.supplier}` : stockOut.length ? "supplier instability — a stock-out was detected" : "supplier instability — the supplier price went up";
  } else if (moderate) {
    verdict = "CAUTION";
    stance = "caution";
    note = riskScore !== null && riskScore >= T.riskHigh ? `risk score ${riskScore}/100` : crossWarn[0] ? crossWarn[0].title : "moderate product or supplier concerns";
  } else if (riskScore === null && !cls && !d.productRisks.length && !sup) {
    verdict = "UNKNOWN";
    stance = "insufficient";
    note = "no risk analysis, product checks or supplier capture to judge from";
  } else {
    verdict = "CLEAR";
    stance = "positive";
    note = `no serious concern in the stored evidence (risk ${score(riskScore)})${sup ? `, supplier ${sup.stockStatus.replace(/_/g, " ")}` : ""}`;
  }
  const signalIds = [...stockOut, ...priceUp].map((s) => `sig:${s.key}`).filter((id) => ctx.pool.has(id));
  const ev = ids(c.ids.risk, concerns.map((y) => y.id), c.ids.risks, c.ids.supplierStock, c.ids.supplierDelivery, signalIds, crossWarn.flatMap((f) => f.evidenceIds));
  const draft = draftFor((dr) => productAnswer({ ...ctx.plan, intent: "RISK_ANALYSIS", productIds: [d.productId] }, data, ctx.pool, dr));
  const findings: Statement[] = [st(`Risk score ${score(riskScore)}${d.scores.risk.summary ? ` — ${d.scores.risk.summary}` : ""}`, [c.ids.risk])];
  if (sup) findings.push(st(`Supplier (${sup.supplier}): ${sup.stockStatus.replace(/_/g, " ")}${sup.deliveryDaysMax !== null ? `, delivery up to ${sup.deliveryDaysMax} days` : ""}.`, ids(c.ids.supplierStock, c.ids.supplierDelivery), supplierUnstable ? "negative" : "neutral"));
  for (const s of [...stockOut, ...priceUp].slice(0, 3)) findings.push(st(`${s.title}${s.detail ? ` — ${s.detail}` : ""}`, [`sig:${s.key}`], "warning"));
  const claims: Claim[] = [];
  concerns.forEach((y) => claims.push({ kind: "risk", text: `${y.x.title} (severity ${y.x.severity}/3).`, value: y.x.severity, evidenceIds: ids(y.id), subjectId: d.productId }));
  d.productRisks.forEach((r, i) => claims.push({ kind: "risk", text: `${r.label} (product check, severity ${r.severity}/3).`, value: r.severity, evidenceIds: ids(c.ids.risks[i]), subjectId: d.productId }));
  if (sup && c.ids.supplierStock) claims.push({ kind: "risk", text: `Supplier stock: ${sup.stockStatus.replace(/_/g, " ")}.`, value: sup.stockStatus === "unknown" ? null : sup.stockStatus.replace(/_/g, " "), evidenceIds: [c.ids.supplierStock], subjectId: d.productId });
  const missing: Statement[] = [];
  if (!sup) missing.push(st("A recent supplier capture (stock and delivery) — supplier stability is unknown.", [], "warning"));
  return { subject: productSubject(ctx, d, verdict, stance, note, ev, { blocking, missing: missing.map((m) => m.text) }), findings, claims, missing: [...missing, ...draft.missing], risks: draft.risks, assumptions: draft.assumptions };
}

const RISK_ANALYST: AgentDefinition = {
  role: "RISK_ANALYST",
  critical: true,
  policy: { role: "RISK_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getProductIntelligence", "getProductRisks", "getReviewIntelligence", "getSignals", "getBrowserEvidence", "getImportedEvidence", "searchProducts", "getMarketPulse", "getExternalEvidence"] },
  run(ctx, task) {
    if (task.mode === "shortlist") {
      const data = ctx.data(["searchProducts", "getMarketPulse", "getSignals", "getProductRisks"]);
      const { draft, productIds } = portfolioShortlist(ctx, data, task.intent);
      return shortlistOutput(ctx, task, draft, productIds, (d) => riskJudge(ctx, d, data), "RISK ANALYST");
    }
    const out = base();
    const products = ctx.products();
    const data = ctx.data(["getProductIntelligence", "getProductRisks", "getSignals", "getImportedEvidence", "getReviewIntelligence", "getExternalEvidence"]);
    const many = products.length > 1;
    for (const d of products) {
      const j = riskJudge(ctx, d, data);
      // external risk context: Companies House status / overdue filings and risk-term news.
      // A non-active or overdue supplier company can only LOWER a CLEAR call to CAUTION.
      const x = externalFor(ctx, d, data.external, ctx.settings.currency);
      out.risks.push(...x.st.risks.map(prefixed(d.title, many)));
      out.claims.push(...x.claims.filter((c) => c.kind === "company_registration" || c.kind === "news_event"));
      if (x.companyRisk && j.subject.verdict === "CLEAR") {
        j.subject.verdict = "CAUTION";
        j.subject.stance = "caution";
        j.subject.note = `${j.subject.note}; the linked company's Companies House record needs checking (not active or overdue filings)`;
      }
      out.subjects.push(j.subject);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.claims.push(...j.claims);
      out.missing.push(...j.missing.map(prefixed(d.title, many)));
      out.risks.push(...j.risks.map(prefixed(d.title, many)));
      out.assumptions.push(...j.assumptions);
    }
    const s0 = out.subjects[0];
    if (s0 && products[0]) {
      const c = ctx.caseFor(products[0]);
      out.nextAction = s0.verdict === "BLOCK" ? st("Don't source it unless the serious check is resolved (e.g. brand permission or safety certification).", ids(c.ids.concerns, c.ids.risks), "negative") : s0.verdict === "HOLD" ? st("Capture the supplier page again (or find a second supplier) before committing stock.", ids(c.ids.supplierStock), "warning") : s0.verdict === "UNKNOWN" ? st("Capture the supplier page so stock and delivery can be checked.", [], "warning") : null;
    }
    return { ...out, findings: dedupe(out.findings), risks: dedupe(out.risks), missing: dedupe(out.missing), assumptions: [...new Set(out.assumptions)], ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// SEASONAL ANALYST — UK calendar timing (never demand)
// ===========================================================================

function seasonalJudge(ctx: AgentContext, d: ProductDossier) {
  const c = ctx.caseFor(d);
  const s = d.seasonal;
  const b = s?.best ?? null;
  let verdict: string;
  let stance: AgentStance;
  let note: string;
  if (!s) {
    verdict = "NO SEASONAL DATA";
    stance = "insufficient";
    note = "no seasonal evaluation stored for this product";
  } else if (s.evergreen || !b) {
    verdict = "EVERGREEN";
    stance = "info";
    note = "no seasonal window drives its timing (from its own title and category)";
  } else if ((b.phase === "research" || b.phase === "upcoming") && b.lateEntryRisk === "LOW") {
    verdict = "GOOD TIMING";
    stance = "positive";
    note = `${b.name}: ${b.phase} phase, selling ${formatDay(b.sellingStart)} → ${formatDay(b.sellingEnd)} — enough lead time`;
  } else if (b.lateEntryRisk === "HIGH" || b.lateEntryRisk === "TOO_LATE" || b.phase === "closing" || b.phase === "closed") {
    verdict = "LATE";
    stance = "caution";
    note = `${b.name} is ${b.phase} (late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")}) — stock may arrive after the peak`;
  } else {
    verdict = "IN SEASON";
    stance = "info";
    note = `${b.name}: ${b.phase} phase until ${formatDay(b.sellingEnd)} (late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")})`;
  }
  const findings: Statement[] = [];
  if (s?.summary) findings.push(st(s.summary, [c.ids.seasonal]));
  for (const f of c.cross.filter((x) => x.key === "demand_season" || x.key === "momentum_season")) findings.push({ text: `${f.title}: ${f.text}`, evidenceIds: f.evidenceIds, tone: f.stance === "supports" ? "positive" : f.stance === "warns" ? "warning" : "neutral" });
  const claims: Claim[] = b && c.ids.seasonal ? [{ kind: "timing", text: `${b.name}: ${b.phase}, late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")}.`, value: `${b.phase}, late-entry risk ${b.lateEntryRisk.replace(/_/g, " ")}`, evidenceIds: [c.ids.seasonal], subjectId: d.productId }] : [];
  return { subject: productSubject(ctx, d, verdict, stance, note, ids(c.ids.seasonal)), findings, claims };
}

const SEASONAL_ANALYST: AgentDefinition = {
  role: "SEASONAL_ANALYST",
  critical: false,
  policy: { role: "SEASONAL_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getSeasonalOpportunities", "getProductIntelligence", "searchProducts", "getMarketPulse", "getExternalEvidence"] },
  run(ctx, task) {
    const assumption = "Seasonal guidance is timing from the UK calendar and the product's own keywords — never a demand or sales forecast.";
    if (task.mode === "shortlist") {
      const data = ctx.data(["getSeasonalOpportunities", "searchProducts", "getMarketPulse"]);
      const { draft, productIds } = portfolioShortlist(ctx, data, task.intent);
      const out = shortlistOutput(ctx, task, draft, productIds, (d) => seasonalJudge(ctx, d), "SEASONAL ANALYST");
      return { ...out, assumptions: [...out.assumptions, assumption] };
    }
    const out = base();
    const products = ctx.products();
    const ext = ctx.data(["getSeasonalOpportunities", "getExternalEvidence"]).external;
    const many = products.length > 1;
    for (const d of products) {
      const j = seasonalJudge(ctx, d);
      out.subjects.push(j.subject);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.claims.push(...j.claims);
      // timing context only: current social / news attention, never a seasonal demand forecast
      out.findings.push(...externalFor(ctx, d, ext, ctx.settings.currency).st.context.map(prefixed(d.title, many)));
    }
    out.assumptions.push(assumption);
    const s0 = out.subjects[0];
    if (s0?.verdict === "LATE") out.nextAction = st("Only source for this window if delivery is fast — otherwise plan for next year's research phase.", s0.evidenceIds, "warning");
    else if (s0?.verdict === "GOOD TIMING") out.nextAction = st("Source and list during the research phase so you're live before the selling window opens.", s0.evidenceIds);
    return { ...out, ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// REVIEW ANALYST — ratings and recurring complaints (never a sales figure)
// ===========================================================================

function reviewJudge(ctx: AgentContext, d: ProductDossier) {
  const c = ctx.caseFor(d);
  const r = d.evidence?.reviews ?? null;
  let verdict: string;
  let stance: AgentStance;
  let note: string;
  if (!r) {
    verdict = "NOT CAPTURED";
    stance = "insufficient";
    note = "no reviews captured for this product";
  } else if (r.averageRating === null) {
    verdict = "NO RATING";
    stance = "insufficient";
    note = `reviews captured on ${r.sourceDomain} but no average rating was visible`;
  } else if (r.averageRating < T.poorRating) {
    verdict = "NEGATIVE";
    stance = "negative";
    note = `${r.averageRating.toFixed(1)}★ on ${r.sourceDomain} — buyers are dissatisfied`;
  } else if (r.averageRating >= 4.3 && !r.recurringProblems.length && r.complaints.length <= 1) {
    verdict = "POSITIVE";
    stance = "positive";
    note = `${r.averageRating.toFixed(1)}★ on ${r.sourceDomain} with no recurring problem`;
  } else {
    verdict = "MIXED";
    stance = "caution";
    note = `${r.averageRating.toFixed(1)}★ on ${r.sourceDomain}${r.recurringProblems.length ? `, but buyers repeat: ${r.recurringProblems.slice(0, 2).join("; ")}` : ""}`;
  }
  const findings: Statement[] = [];
  const claims: Claim[] = [];
  if (r) {
    if (r.averageRating !== null) findings.push(st(`${r.averageRating.toFixed(1)}★${r.reviewCount !== null ? ` from ${num(r.reviewCount)} reviews` : ""} on ${r.sourceDomain} — a review count is never a sales figure.`, ids(c.ids.reviewRating, c.ids.reviewCount)));
    const inferred = r.themesOrigin === "inferred" ? " (themes INFERRED from excerpts you captured)" : "";
    if (r.recurringProblems.length) findings.push(st(`Recurring problems${inferred}: ${r.recurringProblems.slice(0, 4).join("; ")}.`, [c.ids.reviewProblems], "warning"));
    if (r.complaints.length) findings.push(st(`Complaints${inferred}: ${r.complaints.slice(0, 4).join("; ")}.`, [c.ids.reviewComplaints], "warning"));
    if (r.positiveThemes.length) findings.push(st(`What buyers like${inferred}: ${r.positiveThemes.slice(0, 4).join("; ")}.`, [c.ids.reviewPositives], "positive"));
    if (r.averageRating !== null && c.ids.reviewRating) claims.push({ kind: "reviews", text: `Average rating ${r.averageRating.toFixed(1)}★.`, value: `${r.averageRating.toFixed(1)}★`, evidenceIds: [c.ids.reviewRating], subjectId: d.productId });
    if (r.reviewCount !== null && c.ids.reviewCount) claims.push({ kind: "reviews", text: `${num(r.reviewCount)} reviews (not sales).`, value: r.reviewCount, evidenceIds: [c.ids.reviewCount], subjectId: d.productId });
  }
  const contradictions = c.contradictions.filter((x) => x.key === "ratings_complaints");
  const ev = ids(c.ids.reviewRating, c.ids.reviewCount, c.ids.reviewProblems, c.ids.reviewComplaints, c.ids.reviewPositives);
  return { subject: productSubject(ctx, d, verdict, stance, note, ev, { contradictions: contradictions.length }), findings, claims, contradictions };
}

const REVIEW_ANALYST: AgentDefinition = {
  role: "REVIEW_ANALYST",
  critical: false,
  policy: { role: "REVIEW_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getReviewIntelligence", "getBrowserEvidence", "getProductIntelligence", "searchProducts"] },
  run(ctx, task) {
    if (task.mode === "shortlist") {
      const data = ctx.data(["searchProducts", "getReviewIntelligence", "getBrowserEvidence"]);
      const { draft, productIds } = portfolioShortlist(ctx, data, task.intent);
      return shortlistOutput(ctx, task, draft, productIds, (d) => reviewJudge(ctx, d), "REVIEW ANALYST");
    }
    const out = base();
    const products = ctx.products();
    ctx.data(["getReviewIntelligence"]);
    const many = products.length > 1;
    for (const d of products) {
      const j = reviewJudge(ctx, d);
      out.subjects.push(j.subject);
      out.findings.push(...j.findings.map(prefixed(d.title, many)));
      out.claims.push(...j.claims);
      out.contradictions.push(...j.contradictions);
      if (j.subject.stance === "insufficient") out.missing.push(prefixed(d.title, many)(st("Reviews — capture the product page with review excerpts using the Browser Companion.", [], "warning")));
    }
    out.assumptions.push("Ratings and review counts describe buyer satisfaction on the captured page — never how many were sold.");
    const s0 = out.subjects[0];
    if (s0 && (s0.verdict === "MIXED" || s0.verdict === "NEGATIVE")) out.nextAction = st("Address the recurring complaint in your listing (photos, sizing, description) or choose a better variant.", s0.evidenceIds, "warning");
    return { ...out, ...summarise(out.subjects, "No analysed product to assess.") };
  },
};

// ===========================================================================
// LISTING / PSYCHOLOGY / CREATIVE — content quality (drafts only, never published)
// ===========================================================================

const avg = (xs: Array<number | null>) => {
  const k = xs.filter((x): x is number => x !== null);
  return k.length ? Math.round(k.reduce((a, b) => a + b, 0) / k.length) : null;
};
const qualityVerdict = (s: number | null) => (s === null ? "UNKNOWN" : s >= 70 ? "STRONG" : s >= 45 ? "NEEDS WORK" : "WEAK");

function listingSubjectFor(ctx: AgentContext, d: ProductDossier, verdict: string, note: string, evidenceIds: string[]): AgentSubject {
  return { ...productSubject(ctx, d, verdict, verdict === "UNKNOWN" || verdict.startsWith("NO ") ? "insufficient" : "info", note, evidenceIds) };
}

function fromListingDraft(draft: Draft): Pick<AgentOutput, "findings" | "risks" | "missing" | "assumptions" | "nextAction"> {
  return { findings: dedupe([...draft.why, ...draft.opportunity]), risks: dedupe(draft.risks), missing: dedupe([...draft.missing, ...draft.unavailable]), assumptions: draft.assumptions, nextAction: draft.next[0] ?? null };
}

const LISTING_ANALYST: AgentDefinition = {
  role: "LISTING_ANALYST",
  critical: false,
  policy: { role: "LISTING_ANALYST", capabilities: ["analyse", "read_evidence", "recommend", "draft"], tools: ["getListingPsychology", "getProductIntelligence", "getReviewIntelligence"] },
  run(ctx) {
    const out = base();
    const d = ctx.products()[0];
    const data = ctx.data(["getProductIntelligence", "getListingPsychology", "getReviewIntelligence"]);
    const l = d ? data.listings.find((x) => x.productId === d.productId) : undefined;
    if (!d || !l) return { ...out, verdict: null, stance: "insufficient", headline: "No listing analysis is available for this product.", missing: [st("Listing analysis needs an analysed product (its own title, specifics and features).", [], "warning")] };
    ctx.use("draft");
    const plan = { ...ctx.plan, productIds: [d.productId] };
    const title = draftFor((dr) => listingAnswer({ ...plan, intent: "TITLE_STRUCTURE" }, data, ctx.pool, dr));
    const desc = draftFor((dr) => listingAnswer({ ...plan, intent: "DESCRIPTION_WEAKNESSES" }, data, ctx.pool, dr));
    const s = avg([l.titleScore.score, l.description.completeness.score, l.description.readability.score, l.searchVisibility.score]);
    const verdict = qualityVerdict(s);
    const lid = (k: string) => `l:${d.productId}:${k}`;
    const ev = ["title", "title-score", "completeness", "readability", "visibility", "terms"].map(lid).filter((id) => ctx.pool.has(id));
    out.subjects.push(listingSubjectFor(ctx, d, verdict, `title ${score(l.titleScore.score)}, completeness ${score(l.description.completeness.score)}, readability ${score(l.description.readability.score)}, search visibility ${score(l.searchVisibility.score)}`, ev));
    const a = fromListingDraft(title);
    const b = fromListingDraft(desc);
    out.findings = dedupe([...a.findings, ...b.findings]);
    out.risks = dedupe([...a.risks, ...b.risks]);
    out.missing = dedupe([...a.missing, ...b.missing]);
    out.assumptions = [...new Set([...a.assumptions, ...b.assumptions, "Suggested titles and descriptions are drafts for you to review — nothing is published or changed on eBay."])];
    out.nextAction = a.nextAction ?? b.nextAction;
    out.claims.push({ kind: "other", text: `Title score ${score(l.titleScore.score)}.`, value: l.titleScore.score, evidenceIds: [lid("title-score")], subjectId: d.productId });
    return { ...out, verdict, stance: out.subjects[0].stance, headline: `Listing content for “${d.title}”: ${verdict} (${score(s)})` };
  },
};

const PSYCHOLOGY_ANALYST: AgentDefinition = {
  role: "PSYCHOLOGY_ANALYST",
  critical: false,
  policy: { role: "PSYCHOLOGY_ANALYST", capabilities: ["analyse", "read_evidence", "recommend", "draft"], tools: ["getListingPsychology", "getProductIntelligence", "getReviewIntelligence"] },
  run(ctx) {
    const out = base();
    const d = ctx.products()[0];
    const data = ctx.data(["getProductIntelligence", "getListingPsychology", "getReviewIntelligence"]);
    const l = d ? data.listings.find((x) => x.productId === d.productId) : undefined;
    if (!d || !l) return { ...out, verdict: null, stance: "insufficient", headline: "No listing psychology analysis is available for this product.", missing: [st("Psychology analysis needs an analysed product.", [], "warning")] };
    const draft = draftFor((dr) => listingAnswer({ ...ctx.plan, productIds: [d.productId], intent: "LISTING_PSYCHOLOGY" }, data, ctx.pool, dr));
    const s = avg([l.psychology.score, l.trust.score]);
    const verdict = qualityVerdict(s);
    const ev = ["psychology", "trust", "title"].map((k) => `l:${d.productId}:${k}`).filter((id) => ctx.pool.has(id));
    out.subjects.push(listingSubjectFor(ctx, d, verdict, `conversion psychology ${score(l.psychology.score)}, UK trust ${score(l.trust.score)} (${l.trust.missing.length} missing trust signal${l.trust.missing.length === 1 ? "" : "s"})`, ev));
    Object.assign(out, fromListingDraft(draft));
    out.findings.push(...draft.cross.map((f) => ({ text: `${f.title}: ${f.text}`, evidenceIds: f.evidenceIds, tone: (f.stance === "warns" ? "warning" : "neutral") as Statement["tone"] })));
    out.assumptions = [...new Set([...out.assumptions, "Recommendations are ethical persuasion only — never fake scarcity, urgency, reviews or badges — and you decide what to apply."])];
    return { ...out, verdict, stance: out.subjects[0].stance, headline: `Listing psychology for “${d.title}”: ${verdict} (${score(s)})` };
  },
};

const CREATIVE_ANALYST: AgentDefinition = {
  role: "CREATIVE_ANALYST",
  critical: false,
  policy: { role: "CREATIVE_ANALYST", capabilities: ["analyse", "read_evidence", "recommend", "draft"], tools: ["getCreativeRecommendations", "getProductIntelligence", "getReviewIntelligence"] },
  run(ctx) {
    const out = base();
    const d = ctx.products()[0];
    const data = ctx.data(["getProductIntelligence", "getCreativeRecommendations", "getReviewIntelligence"]);
    const cr = d ? data.creative.find((x) => x.productId === d.productId) : undefined;
    if (!d || !cr || !cr.prompts.length) return { ...out, verdict: "NO PRODUCT FACTS", stance: "insufficient", headline: "No product facts to build image concepts from.", missing: [st("Image concepts are built only from the product's own facts — analyse the product first.", [], "warning")] };
    ctx.use("draft");
    const draft = draftFor((dr) => listingAnswer({ ...ctx.plan, productIds: [d.productId], intent: "IMAGE_CONCEPTS" }, data, ctx.pool, dr));
    const factsId = `cr:${d.productId}:facts`;
    out.subjects.push(listingSubjectFor(ctx, d, "READY", `${cr.prompts.length} shot concepts from its own facts`, [factsId]));
    Object.assign(out, fromListingDraft(draft));
    out.assumptions = [...new Set([...out.assumptions, "Concepts are drafts for your own photos — no text, logos, badges or fake stickers on images."])];
    return { ...out, verdict: "READY", stance: "info", headline: `${cr.prompts.length} image concepts for “${d.title}”, built from its own facts` };
  },
};

// ===========================================================================
// SELLER ANALYST — competitors in the user's research (public listing evidence only)
// ===========================================================================

function threatVerdict(s: number | null): { verdict: string; stance: AgentStance } {
  if (s === null) return { verdict: "UNKNOWN", stance: "insufficient" };
  if (s >= 60) return { verdict: "HIGH THREAT", stance: "caution" };
  if (s >= 35) return { verdict: "MODERATE THREAT", stance: "info" };
  return { verdict: "LOW THREAT", stance: "info" };
}

const SELLER_ANALYST: AgentDefinition = {
  role: "SELLER_ANALYST",
  critical: false,
  policy: { role: "SELLER_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "recommend"], tools: ["getSellerIntelligence", "compareSellers", "searchSellers"] },
  run(ctx, task) {
    const out = base();
    if (task.intent === "THREATS") {
      const data = ctx.data(["searchSellers"]);
      for (const t of data.sellerTrends.slice(0, 5)) {
        const id = ctx.pool.add({ id: `st:${t.sellerKey}`, kind: "seller", provenance: "INFERRED", source: "Arbitra seller observations over time (your research)", subject: t.username, sellerKey: t.sellerKey, field: "Getting stronger", value: t.signals.join("; ") || "growth observed", observedAt: t.since, href: `/sellers/${t.sellerKey}` });
        out.subjects.push({ kind: "seller", id: t.sellerKey, title: t.username, verdict: "STRENGTHENING", stance: "caution", confidence: 40, note: t.signals.slice(0, 2).join("; ") || "growth between observations", evidenceIds: [id], inferredShare: 1 });
        out.findings.push(st(`${t.username} is getting stronger${t.signals.length ? `: ${t.signals.slice(0, 2).join("; ")}` : ""} (since ${t.since?.slice(0, 10) ?? "an earlier observation"}).`, [id], "warning"));
      }
      out.missing.push(st("Competitor sales, revenue and conversion aren't visible to Arbitra and are never estimated.", []));
      out.assumptions.push("Seller changes are measured between your own seller-research observations — never back-filled.");
      if (!out.subjects.length) return { ...out, verdict: "NONE DETECTED", stance: "info", headline: "No seller in your research is measurably getting stronger (needs two observations)." };
      return { ...out, verdict: `${out.subjects.length} STRENGTHENING`, stance: "caution", headline: `${out.subjects.length} seller${out.subjects.length === 1 ? "" : "s"} in your research getting stronger` };
    }
    const compare = task.sellerKeys.length >= 2;
    const data = ctx.data(compare ? ["getSellerIntelligence", "compareSellers"] : ["getSellerIntelligence"]);
    if (compare) ctx.use("compare");
    const plan = { ...ctx.plan, sellerKeys: task.sellerKeys };
    const drafts: Draft[] = compare ? [draftFor((dr) => compareSellersAnswer({ ...plan, intent: "COMPARE_SELLERS" }, data, ctx.pool, dr))] : task.sellerKeys.slice(0, 3).map((k) => draftFor((dr) => sellerAnswer({ ...plan, intent: "SELLER_ANALYSIS", sellerKeys: [k] }, data, ctx.pool, dr)));
    for (const b of data.sellers.filter((x) => task.sellerKeys.includes(x.dossier.sellerKey))) {
      const sid = sellerEvidence(b, ctx.pool);
      const tv = threatVerdict(b.dossier.threatScore.score);
      const ev = ids(sid.threat, sid.strength, sid.overlap, sid.feedback, sid.listings, sid.positioning, sid.shipping);
      const conf = analystConfidence({ evidence: ctx.pool.cited(ev), contradictions: 0, missingCritical: b.dossier.observedActivity.changeTracking ? [] : ["Repeated seller observations"], now: ctx.now, isDemo: b.dossier.isDemo });
      out.subjects.push({ kind: "seller", id: b.dossier.sellerKey, title: b.dossier.identity.username, verdict: tv.verdict, stance: tv.stance, confidence: conf.score, note: `threat ${score(b.dossier.threatScore.score)}, strength ${score(b.dossier.sellerStrength.score)}${b.dossier.pricePositioning ? `, prices ${b.dossier.pricePositioning.label}` : ""}`, evidenceIds: ev, inferredShare: inferredShareOf(ctx.pool.cited(ev)) });
      out.claims.push({ kind: "competition", text: `Threat to you ${score(b.dossier.threatScore.score)}.`, value: b.dossier.threatScore.score, evidenceIds: ids(sid.threat), subjectId: b.dossier.sellerKey });
    }
    for (const dr of drafts) {
      out.findings.push(...dr.why);
      out.risks.push(...dr.risks);
      out.missing.push(...dr.missing, ...dr.unavailable);
      out.assumptions.push(...dr.assumptions);
      if (!out.nextAction && dr.next[0]) out.nextAction = dr.next[0];
    }
    out.findings = dedupe(out.findings);
    out.risks = dedupe(out.risks);
    out.missing = dedupe(out.missing);
    out.assumptions.push("Only listing-level evidence from your research — competitor sales, revenue and profit are never estimated.");
    if (!out.subjects.length) return { ...out, verdict: null, stance: "insufficient", headline: drafts[0]?.headline || "That seller isn't in your research." };
    const s0 = out.subjects[0];
    return { ...out, verdict: compare ? `${out.subjects.length} COMPARED` : s0.verdict, stance: compare ? "info" : s0.stance, headline: drafts[0]?.headline || `${s0.title}: ${s0.verdict}` };
  },
};

// ===========================================================================
// OWN BUSINESS ANALYST — your verified Seller Hub results (historical)
// ===========================================================================

const OWN_BUSINESS_ANALYST: AgentDefinition = {
  role: "OWN_BUSINESS_ANALYST",
  critical: false,
  policy: { role: "OWN_BUSINESS_ANALYST", capabilities: ["analyse", "compare", "read_evidence", "read_own_store", "recommend"], tools: ["getOwnBusinessPerformance", "getImportedEvidence", "getProductIntelligence", "getSellerIntelligence"] },
  run(ctx, task) {
    ctx.use("read_own_store");
    const out = base();
    const storeLevel = task.intent === "OWN_BUSINESS" || task.intent === "SELLER_VS_ME" || ctx.plan.aboutOwnStore || !task.productIds.length;
    const data = ctx.data(task.intent === "SELLER_VS_ME" ? ["getOwnBusinessPerformance", "getSellerIntelligence"] : ["getOwnBusinessPerformance", "getImportedEvidence", ...(task.productIds.length ? (["getProductIntelligence"] as const) : [])]);
    const headlines: string[] = [];
    if (storeLevel) {
      const plan = { ...ctx.plan, sellerKeys: task.sellerKeys };
      const draft = task.intent === "SELLER_VS_ME" ? draftFor((dr) => sellerVsMeAnswer({ ...plan, intent: "SELLER_VS_ME" }, data, ctx.pool, dr)) : draftFor((dr) => ownBusinessAnswer({ ...plan, intent: "OWN_BUSINESS" }, data, ctx.pool, dr));
      const ob = data.ownBusiness;
      const storeIds = ctx.pool.all().filter((e) => e.id.startsWith("own:")).map((e) => e.id);
      const conf = draft.confidence ?? analystConfidence({ evidence: ctx.pool.cited(storeIds), contradictions: 0, missingCritical: [], now: ctx.now });
      out.subjects.push({ kind: "store", id: "own-store", title: "Your store", verdict: !ob?.hasData ? "NO DATA" : ob.stale ? "STALE DATA" : "VERIFIED DATA", stance: !ob?.hasData ? "insufficient" : "info", confidence: conf.score, note: ob?.hasData ? `OWN STORE VERIFIED DATA${ob.period ? ` ${ob.period.start.slice(0, 10)} → ${ob.period.end.slice(0, 10)}` : ""}` : "no Seller Hub reports imported", evidenceIds: storeIds.slice(0, 12), inferredShare: inferredShareOf(ctx.pool.cited(storeIds)) });
      out.findings.push(...draft.why, ...draft.tables.flatMap((t) => tableStatements(t, 9)), ...draft.items.slice(0, 4).map((i) => ({ ...i.reason, text: `${i.title}: ${i.reason.text}` })));
      out.risks.push(...draft.risks);
      out.missing.push(...draft.missing, ...draft.unavailable);
      out.assumptions.push(...draft.notes.filter((n) => /historical|your store|never live/i.test(n)));
      if (draft.next[0]) out.nextAction = draft.next[0];
      if (ob?.hasData && ctx.pool.has("own:units")) out.claims.push({ kind: "sales_volume", text: `Your store sold ${num(ob.totals.units)} units in the imported period.`, value: ob.totals.units, evidenceIds: ["own:units"], subjectId: "own-store" });
      headlines.push(draft.headline);
    }
    const products = task.productIds.length ? ctx.products() : [];
    for (const d of products) {
      const c: ProductCase = ctx.caseFor(d);
      const own = d.evidence?.ownSales ?? null;
      const ol = d.ownListing;
      let verdict: string;
      let stance: AgentStance;
      let note: string;
      if (!own && !ol) {
        verdict = "NO OWN SALES DATA";
        stance = "insufficient";
        note = "none of your Seller Hub data is linked to this product";
      } else if ((own && own.units30 === 0) || (ol?.salesConversionPct != null && ol.salesConversionPct < T.weakConversionPct)) {
        verdict = "UNDERPERFORMING";
        stance = "caution";
        note = own && own.units30 === 0 ? "0 units in the last 30 days of your data" : `your listing converts at ${pct(ol?.salesConversionPct ?? null, 2)}`;
      } else {
        verdict = own && own.unitsTotal > 0 ? "PROVEN" : "LISTED, NO SALES YET";
        stance = own && own.unitsTotal > 0 ? "positive" : "insufficient";
        note = own ? `you sold ${num(own.unitsTotal)}${own.units30 !== null ? ` (${num(own.units30)} in the last 30 days of your data)` : ""}` : "listing report linked, no orders yet";
      }
      const ev = ids(c.ids.ownUnits, c.ids.ownUnits30, c.ids.ownConversion, c.ids.ownCtr, c.ids.ownViews);
      const contradictions = c.contradictions.filter((x) => x.key === "own_vs_research" || x.key === "interest_conversion");
      out.subjects.push(productSubject(ctx, d, verdict, stance, note, ev, { contradictions: contradictions.length }));
      out.contradictions.push(...contradictions);
      if (own && c.ids.ownUnits) {
        out.findings.push(st(`${d.title}: you sold ${num(own.unitsTotal)}${own.units30 !== null ? ` (${num(own.units30)} in the last 30 days of your data)` : ""} — OWN STORE VERIFIED, historical.`, ids(c.ids.ownUnits, c.ids.ownUnits30), "positive"));
        out.claims.push({ kind: "sales_volume", text: `You sold ${num(own.unitsTotal)} of this product (your Seller Hub orders).`, value: own.unitsTotal, evidenceIds: [c.ids.ownUnits], subjectId: d.productId });
      }
      if (ol?.salesConversionPct != null && c.ids.ownConversion) out.findings.push(st(`${d.title}: your listing converts at ${pct(ol.salesConversionPct, 2)}${ol.pageViews !== null ? ` from ${num(ol.pageViews)} page views` : ""}.`, ids(c.ids.ownConversion, c.ids.ownViews)));
      headlines.push(`${d.title}: ${verdict}`);
    }
    out.findings = dedupe(out.findings);
    out.missing = dedupe(out.missing);
    out.assumptions = [...new Set([...out.assumptions, "Own-store figures are historical (as of your report dates), never live, and describe YOUR store only."])];
    const primary = out.subjects.find((s) => s.kind === "product") ?? out.subjects[0];
    if (!primary) return { ...out, verdict: null, stance: "insufficient", headline: "No own-store data to assess." };
    return { ...out, verdict: primary.verdict, stance: primary.stance, headline: headlines.filter(Boolean).join(" · ") || `${primary.title}: ${primary.verdict}` };
  },
};

export const SPECIALIST_DEFINITIONS: Record<SpecialistRole, AgentDefinition> = {
  PRODUCT_HUNTER,
  MARKET_ANALYST,
  SELLER_ANALYST,
  PROFIT_ANALYST,
  RISK_ANALYST,
  SEASONAL_ANALYST,
  PSYCHOLOGY_ANALYST,
  REVIEW_ANALYST,
  LISTING_ANALYST,
  CREATIVE_ANALYST,
  OWN_BUSINESS_ANALYST,
};

/** Re-exported for the Evidence Auditor and tests. */
export type { AgentClaim };
