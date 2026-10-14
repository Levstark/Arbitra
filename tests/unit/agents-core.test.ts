import { describe, expect, it } from "vitest";
import { buildCase } from "@/lib/analyst/case";
import { EvidencePool } from "@/lib/analyst/provenance";
import type { AnalystLanguageProvider } from "@/lib/analyst/provider";
import { DETERMINISTIC_PROVIDER } from "@/lib/analyst/provider";
import { auditRun, EVIDENCE_AUDITOR } from "@/lib/agents/auditor";
import { AgentContext, type AgentDefinition, type AgentOutput } from "@/lib/agents/context";
import { orchestrate, resolveSubject } from "@/lib/agents/orchestrator";
import { APPROVAL_REQUIRED_CAPABILITIES, authorize, checkRecommendation, FORBIDDEN_CAPABILITIES, PermissionDeniedError, requestAction, validatePolicy, type AgentPolicy } from "@/lib/agents/permissions";
import { AGENT_REGISTRY, defineRegistry } from "@/lib/agents/registry";
import { planRoute } from "@/lib/agents/routing";
import { runJobs } from "@/lib/agents/runner";
import { SPECIALIST_DEFINITIONS } from "@/lib/agents/specialists";
import type { AgentResult, AgentRole, AgentTask, MultiAgentRunResult } from "@/lib/agents/types";
import { AGENT_ROLES } from "@/lib/agents/types";
import { creativeBrief, data, dossier, iso, listingBrief, noSoldData, NOW, PID, plan } from "./agents-fixtures";

/**
 * Multi-agent core (pure): routing and agent selection, specialist result structure,
 * grounding, contradictions, conflict resolution (never averaging), the Evidence Auditor
 * against adversarial claims, hallucination resistance, permission boundaries, deterministic
 * provider-free operation and failure handling (throws, timeouts, malformed output).
 */

const ALL = AGENT_ROLES.filter((r) => r !== "ARBITRA_CORE");

async function runFor(q: string, ds = [dossier()], extra: Parameters<typeof data>[1] = {}, opts: { registry?: typeof AGENT_REGISTRY; timeoutMs?: number; provider?: AnalystLanguageProvider; contextProductIds?: string[] } = {}) {
  return orchestrate({ objective: q, plan: plan(q, ds, { contextProductIds: opts.contextProductIds }), data: data(ds, extra), registry: opts.registry, options: { timeoutMs: opts.timeoutMs ?? 5000 }, provider: opts.provider });
}

function grounded(r: MultiAgentRunResult) {
  const ids = new Set(r.evidence.map((e) => e.id));
  for (const x of r.results) for (const s of [...x.findings, ...x.risks, ...x.missing, ...(x.nextAction ? [x.nextAction] : [])]) for (const id of s.evidenceIds) expect(ids.has(id), `${x.role}: ${id}`).toBe(true);
  for (const s of [...r.core.reasons, ...r.core.nextActions, ...r.core.unavailable]) for (const id of s.evidenceIds) expect(ids.has(id), `core: ${id}`).toBe(true);
}

/** Replace one agent's run function (adversarial / broken agents). */
function withAgent(role: AgentRole, run: AgentDefinition["run"], policy?: Partial<AgentPolicy>) {
  const defs = [...Object.values(SPECIALIST_DEFINITIONS), EVIDENCE_AUDITOR].map((d) => (d.role === role ? { ...d, run, policy: { ...d.policy, ...policy } } : d));
  return defineRegistry(defs);
}

const output = (o: Partial<AgentOutput>): AgentOutput => ({ verdict: null, stance: "info", headline: "x", subjects: [], findings: [], claims: [], risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null, ...o });

// ===========================================================================
// Routing / selection
// ===========================================================================

describe("ARBITRA CORE routing", () => {
  it("a sourcing decision selects the core specialists + auditor; optional agents only with evidence; every other agent is skipped with a reason", async () => {
    const r = await runFor("Should I sell the quiet pet fountain?");
    expect(r.selected.map((s) => s.role).sort()).toEqual(["EVIDENCE_AUDITOR", "MARKET_ANALYST", "PRODUCT_HUNTER", "PROFIT_ANALYST", "RISK_ANALYST"]);
    expect([...r.selected.map((s) => s.role), ...r.skipped.map((s) => s.role)].sort()).toEqual([...ALL].sort());
    for (const s of r.skipped) expect(s.reason).toMatch(/\w{4,}/);
    expect(r.skipped.find((s) => s.role === "REVIEW_ANALYST")!.reason).toMatch(/no captured reviews/i);
    expect(r.skipped.find((s) => s.role === "SEASONAL_ANALYST")!.reason).toMatch(/seasonal/i);
    expect(r.results.map((x) => x.role).sort()).toEqual(r.selected.map((s) => s.role).sort()); // only invoked agents have results
  });

  it("adds optional agents when their evidence exists (reviews, seasonal fit, own sales)", async () => {
    const d = dossier({
      evidence: { ...dossier().evidence!, reviews: { averageRating: 4.6, reviewCount: 900, distribution: null, complaints: [], recurringProblems: [], positiveThemes: ["Quiet"], themesOrigin: "observed", sourceDomain: "amazon.co.uk", observedAt: iso(1) }, ownSales: { unitsTotal: 14, units30: 6, revenue: 390, firstSaleAt: iso(60), lastSaleAt: iso(2), orders: 12 } as never },
      seasonal: { score: 70, summary: "Christmas gift fit", evergreen: false, openingSoon: true, closingSoon: false, best: { eventId: "christmas", name: "Christmas", phase: "research", lateEntryRisk: "LOW", daysRemaining: 80, relevance: 70, researchStart: "2026-10-01", sellingStart: "2026-11-01", sellingEnd: "2026-12-24" }, eventIds: ["christmas"] },
    });
    const r = await runFor("Should I sell the quiet pet fountain?", [d]);
    const roles = r.selected.map((s) => s.role);
    expect(roles).toEqual(expect.arrayContaining(["REVIEW_ANALYST", "SEASONAL_ANALYST", "OWN_BUSINESS_ANALYST"]));
    expect(r.selected.filter((s) => !s.required).map((s) => s.role).sort()).toEqual(["OWN_BUSINESS_ANALYST", "REVIEW_ANALYST", "SEASONAL_ANALYST"]);
    grounded(r);
  });

  it("listing words bring in the listing agents; a plain profit question runs only the Profit Analyst (+ auditor)", async () => {
    const ds = [dossier()];
    const listing = await runFor("Should I sell the quiet pet fountain and how should I improve its listing title?", ds, { listings: [listingBrief(PID.fountain)] });
    expect(listing.selected.map((s) => s.role)).toEqual(expect.arrayContaining(["LISTING_ANALYST", "PSYCHOLOGY_ANALYST"]));
    const profit = await runFor("What's the profit on the quiet pet fountain?", ds);
    expect(profit.selected.map((s) => s.role).sort()).toEqual(["EVIDENCE_AUDITOR", "PROFIT_ANALYST"]);
    expect(profit.skipped.find((s) => s.role === "PRODUCT_HUNTER")!.reason).toMatch(/only a profit question/i);
    expect(profit.core.verdict).toBeNull(); // single-domain → no buying verdict
    expect(profit.core.label).toMatch(/PROFIT ANALYST: (STRONG|ADEQUATE)/);
  });

  it("loads only the tools the selected agents declared", () => {
    const ds = [dossier()];
    const route = planRoute(plan("Should I sell the quiet pet fountain?", ds), "Should I sell the quiet pet fountain?");
    expect(route.tools).not.toContain("getListingPsychology");
    expect(route.tools).not.toContain("getCreativeRecommendations");
    expect(route.tools).not.toContain("compareSellers");
    for (const t of route.tools) expect(route.candidates.some((c) => AGENT_REGISTRY.get(c.role)!.policy.tools.includes(t)) || ["getProductIntelligence", "getImportedEvidence", "getSignals"].includes(t)).toBe(true);
  });

  it("portfolio: the lead shortlists first, wave 2 vets only the shortlist; nothing qualifying → wave 2 skipped honestly", async () => {
    const good = dossier();
    const bad = dossier({ productId: PID.lamp, title: "LED Desk Lamp", opportunity: { score: 25, summary: "Weak" }, classification: { code: "AVOID", label: "AVOID", summary: "Crowded, thin margin", concerns: [{ code: "THIN", dimension: "profit", severity: 3, title: "Thin margin", detail: "x", evidenceId: "e1" }, { code: "CROWD", dimension: "competition", severity: 2, title: "Crowded", detail: "y", evidenceId: "e2" }], supports: [], checks: [] } });
    const r = await runFor("What should I sell this month?", [good, bad]);
    const hunter = r.results.find((x) => x.role === "PRODUCT_HUNTER")!;
    expect(r.selected.find((s) => s.role === "PRODUCT_HUNTER")!.wave).toBe(1);
    expect(hunter.shortlist).toEqual([PID.fountain]);
    for (const role of ["MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST"] as const) {
      expect(r.selected.find((s) => s.role === role)!.wave).toBe(2);
      expect(r.results.find((x) => x.role === role)!.subjects.map((s) => s.id)).toEqual([PID.fountain]);
    }
    expect(r.core.ranking.map((x) => x.id)).toEqual([PID.fountain]);
    const none = await runFor("What should I sell this month?", [bad]);
    expect(none.results.map((x) => x.role)).toEqual(expect.arrayContaining(["PRODUCT_HUNTER"]));
    expect(none.skipped.filter((s) => /shortlisted no products/.test(s.reason)).map((s) => s.role).sort()).toEqual(["MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST", "SEASONAL_ANALYST"]);
    expect(none.core.verdict).toBeNull();
  });

  it("help and unresolved questions run no agent at all", async () => {
    const help = await runFor("What can you do?");
    expect(help.selected).toEqual([]);
    expect(help.results).toEqual([]);
    const which = await runFor("Should I sell it?", [dossier(), dossier({ productId: PID.lamp, title: "LED Desk Lamp" })]);
    expect(which.results).toEqual([]);
    expect(which.core.headline).toMatch(/which product/i);
  });
});

// ===========================================================================
// Specialist structure + reasoning
// ===========================================================================

describe("specialist results and reasoning quality", () => {
  it("every result carries the full agent contract; claims are namespaced; everything is grounded", async () => {
    const r = await runFor("Should I sell the quiet pet fountain?");
    for (const x of r.results) {
      expect(x.status).toBe("completed");
      expect(x.label).toMatch(/[A-Z ]+/);
      expect(x.task.length).toBeGreaterThan(10);
      expect(Date.parse(x.finishedAt)).toBeGreaterThanOrEqual(Date.parse(x.startedAt));
      expect(x.confidence.score).toBeGreaterThanOrEqual(0);
      for (const c of x.claims) expect(c.id.startsWith(`${x.role}:`)).toBe(true);
      expect(x.toolsUsed.every((t) => AGENT_REGISTRY.get(x.role)!.policy.tools.includes(t))).toBe(true);
      expect(x.capabilitiesUsed.every((c) => (AGENT_REGISTRY.get(x.role)!.policy.capabilities as readonly string[]).includes(c))).toBe(true);
      if (x.role !== "EVIDENCE_AUDITOR") expect(x.evidenceIds.length).toBeGreaterThan(0);
    }
    grounded(r);
    expect(r.audit!.status).toBe("PASS");
    // demand is query-level eBay Product Research → moderate evidence: SELL, never STRONG SELL
    expect(r.core.verdict).toBe("SELL");
    expect(r.core.headline).toMatch(/specialists agree/);
  });

  it("the user's example: Hunter SELL + Risk HOLD (supplier) + Auditor 'demand incomplete' → RESEARCH MORE", async () => {
    const d = noSoldData();
    const low = { ...d, evidence: { ...d.evidence!, supplier: { ...d.evidence!.supplier!, stockStatus: "low_stock" as const } } };
    const r = await runFor("Should I sell the quiet pet fountain?", [low]);
    expect(r.results.find((x) => x.role === "PRODUCT_HUNTER")!.verdict).toBe("SELL");
    expect(r.results.find((x) => x.role === "RISK_ANALYST")!.verdict).toBe("HOLD");
    expect(r.audit!.issues.find((i) => i.code === "DEMAND_EVIDENCE_INCOMPLETE")?.severity).toBe("block");
    expect(r.core.verdict).toBe("RESEARCH_MORE");
    // missing demand evidence already makes the baseline RESEARCH MORE; the auditor block is still recorded
    expect(r.core.policy.some((p) => p.rule === "Evidence Auditor block")).toBe(true);
    expect(r.core.policy[0].detail).toMatch(/RESEARCH REQUIRED/);
    expect(r.core.nextActions[0].text).toMatch(/sold-data demand/i);
    expect(r.core.disagreements[0].positions.map((p) => p.role)).toEqual(expect.arrayContaining(["PRODUCT_HUNTER", "RISK_ANALYST"]));
  });

  it("contradictory evidence (research sells, your listing doesn't) is surfaced and keeps the verdict cautious", async () => {
    const d = dossier({ evidence: { ...dossier().evidence!, ownSales: { unitsTotal: 3, units30: 0, revenue: 80, firstSaleAt: iso(90), lastSaleAt: iso(40), orders: 3 } as never } });
    const r = await runFor("Should I sell the quiet pet fountain?", [d]);
    expect(r.audit!.issues.map((i) => i.code)).toContain("CONTRADICTORY_OBSERVATIONS");
    expect(["SELL", "STRONG_SELL"]).not.toContain(r.core.verdict);
    expect(r.results.find((x) => x.role === "OWN_BUSINESS_ANALYST")!.verdict).toBe("UNDERPERFORMING");
    grounded(r);
  });

  it("conflict resolution weighs evidence — a well-evidenced negative caps the verdict, a weak one only blocks STRONG SELL (never an average)", () => {
    const c = buildCase(dossier(), new EvidencePool(NOW), { now: NOW, minMarginPct: 20 });
    expect(c.verdict.code).toBe("SELL"); // query-level research caps the baseline below STRONG SELL
    const res = (role: AgentRole, stance: AgentResult["stance"], verdict: string, confidence: number, inferredShare: number): AgentResult =>
      ({ role, label: role, task: "t", status: "completed", verdict, stance, headline: "h", subjects: [{ kind: "product", id: c.d.productId, title: c.d.title, verdict, stance, confidence, note: verdict, evidenceIds: [], inferredShare }], findings: [], claims: [], risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null, evidenceIds: [], provenance: {}, confidence: { score: confidence, level: "MEDIUM", factors: [], summary: "" }, toolsUsed: [], capabilitiesUsed: [], shortlist: [], startedAt: "", finishedAt: "", durationMs: 0, error: null }) as AgentResult;
    const audit = { status: "PASS" as const, issues: [], checkedClaims: 0, checkedAgents: 0, confidencePenalty: 0 };
    const positives = [res("PRODUCT_HUNTER", "positive", "STRONG SELL", 80, 0.3), res("PROFIT_ANALYST", "positive", "STRONG", 80, 0.3), res("RISK_ANALYST", "positive", "CLEAR", 80, 0.3)];
    const strongNeg = resolveSubject(c, [...positives, res("MARKET_ANALYST", "negative", "UNFAVOURABLE", 80, 0.2)], audit, { auditorExpected: true, registry: AGENT_REGISTRY });
    expect(strongNeg.verdict).toBe("WATCH");
    expect(strongNeg.disagreement?.outcome).toBe("cautious_side_prevails");
    const weakNeg = resolveSubject(c, [...positives, res("MARKET_ANALYST", "negative", "UNFAVOURABLE", 20, 0.9)], audit, { auditorExpected: true, registry: AGENT_REGISTRY });
    expect(weakNeg.verdict).toBe("SELL");
    expect(weakNeg.disagreement?.outcome).toBe("positive_side_prevails");
    expect(weakNeg.disagreement?.resolution).toMatch(/never averaged/);
    const agree = resolveSubject(c, positives, audit, { auditorExpected: true, registry: AGENT_REGISTRY });
    expect(agree.verdict).toBe("SELL");
    // a Risk hard stop beats every positive agent
    const blocked = resolveSubject(c, [...positives.slice(0, 2), { ...res("RISK_ANALYST", "negative", "BLOCK", 70, 0.3), subjects: [{ ...res("RISK_ANALYST", "negative", "BLOCK", 70, 0.3).subjects[0], blocking: true }] }], audit, { auditorExpected: true, registry: AGENT_REGISTRY });
    expect(blocked.verdict).toBe("AVOID");
    // the auditor missing → no positive verdict
    expect(resolveSubject(c, positives, null, { auditorExpected: true, registry: AGENT_REGISTRY }).verdict).toBe("RESEARCH_MORE");
  });

  it("never raises a verdict above the evidence-based baseline", async () => {
    const d = dossier({ classification: { code: "AVOID", label: "AVOID", summary: "Two serious concerns", concerns: [{ code: "C1", dimension: "competition", severity: 3, title: "Price war", detail: "x", evidenceId: "e" }, { code: "C2", dimension: "timing", severity: 2, title: "Late", detail: "y", evidenceId: "f" }], supports: [], checks: [] } });
    const r = await runFor("Should I sell the quiet pet fountain?", [d]);
    expect(r.results.find((x) => x.role === "PROFIT_ANALYST")!.stance).toBe("positive");
    expect(["AVOID", "STRONG_AVOID"]).toContain(r.core.verdict);
    expect(r.core.policy.some((p) => p.rule === "Never above baseline")).toBe(true);
  });

  it("missing data is reported as missing — profit unknown keeps the verdict at RESEARCH MORE", async () => {
    const d = dossier({ profit: { ...dossier().profit, supplierPrice: null, salePrice: null, netProfit: null, marginPct: null, roiPct: null, breakEven: null, minViable: null, riskAdjusted: null, meetsMinProfit: null, meetsMinMargin: null, missing: ["Supplier price", "Sale price"], salePriceBasis: "none" } });
    const r = await runFor("Should I sell the quiet pet fountain?", [d]);
    const p = r.results.find((x) => x.role === "PROFIT_ANALYST")!;
    expect(p.verdict).toBe("UNKNOWN");
    expect(p.missing.map((m) => m.text).join(" ")).toMatch(/Supplier price — unavailable/);
    expect(["SELL", "STRONG_SELL", "WATCH"]).not.toContain(r.core.verdict);
    expect(r.core.policy.map((x) => x.rule)).toContain("Profit unknown");
  });

  it("is deterministic and needs no language model", async () => {
    const a = await runFor("Should I sell the quiet pet fountain?");
    const b = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { provider: DETERMINISTIC_PROVIDER });
    const strip = (r: MultiAgentRunResult) => JSON.stringify({ core: r.core, sel: r.selected, skip: r.skipped, f: r.results.map((x) => [x.role, x.verdict, x.findings, x.claims]) });
    expect(strip(a)).toBe(strip(b));
    expect(a.provider).toEqual({ id: "deterministic", narrative: null });
  });
});

// ===========================================================================
// Evidence Auditor — adversarial claims
// ===========================================================================

describe("Evidence Auditor", () => {
  const d = dossier({ evidence: { ...dossier().evidence!, reviews: { averageRating: 4.5, reviewCount: 12483, distribution: null, complaints: [], recurringProblems: [], positiveThemes: [], themesOrigin: "observed", sourceDomain: "amazon.co.uk", observedAt: iso(1) }, trend: { keyword: "pet fountain", geo: "GB", direction: "rising", changePct: 40, latestValue: 88, dateTo: iso(3), observedAt: iso(3) } as never, indicators: [{ text: "1K+ bought in past month", sourceDomain: "amazon.co.uk", observedAt: iso(1), kind: "bought" }] as never } });
  const pool = new EvidencePool(NOW);
  const c = buildCase(d, pool, { now: NOW, minMarginPct: 20 });
  const id = (k: string) => `p:${d.productId}:${k}`;
  const agent = (claims: AgentResult["claims"], extra: Partial<AgentResult> = {}): AgentResult =>
    ({ role: "PRODUCT_HUNTER", label: "PRODUCT HUNTER", task: "t", status: "completed", verdict: "SELL", stance: "positive", headline: "h", subjects: [], findings: [], claims, risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null, evidenceIds: [], provenance: {}, confidence: { score: 70, level: "HIGH", factors: [], summary: "" }, toolsUsed: [], capabilitiesUsed: [], shortlist: [], startedAt: "", finishedAt: "", durationMs: 0, error: null, ...extra }) as AgentResult;
  const audit = (claims: AgentResult["claims"], extra: Partial<AgentResult> = {}) => auditRun({ results: [agent(claims, extra)], evidence: pool, cases: new Map([[d.productId, c]]), now: NOW });
  const claim = (kind: AgentResult["claims"][number]["kind"], text: string, value: number | string | null, evidenceIds: string[]) => ({ id: `PRODUCT_HUNTER:${kind}`, kind, text, value, evidenceIds, subjectId: d.productId });
  const codes = (r: ReturnType<typeof auditRun>) => r.issues.map((i) => `${i.severity}:${i.code}`);

  it("product names with numbers in them are context, not invented figures", () => {
    const clockD = dossier({ productId: PID.knife, title: "Clockora 12.5 Inch Wall Clock" });
    const p3 = new EvidencePool(NOW);
    const c3 = buildCase(clockD, p3, { now: NOW, minMarginPct: 20 });
    const r = auditRun({ results: [agent([{ id: "PRODUCT_HUNTER:v", kind: "sales_volume", text: "You sold 520 of “Clockora 12.5 Inch Wall Clock”.", value: 520, evidenceIds: [c3.ids.researchTotalSold!], subjectId: clockD.productId }])], evidence: p3, cases: new Map([[clockD.productId, c3]]), now: NOW });
    expect(r.issues.filter((i) => i.code === "UNGROUNDED_CLAIM")).toEqual([]);
    expect(auditRun({ results: [agent([{ id: "PRODUCT_HUNTER:w", kind: "sales_volume", text: "You sold 999 of it.", value: 520, evidenceIds: [c3.ids.researchTotalSold!], subjectId: clockD.productId }])], evidence: p3, cases: new Map([[clockD.productId, c3]]), now: NOW }).issues.map((i) => i.code)).toContain("UNGROUNDED_CLAIM");
  });

  it("passes honest, correctly-typed claims", () => {
    const r = audit([claim("sold_price", "Average sold price £27.99.", 27.99, [id("research-avg-sold")]), claim("sales_volume", "520 sold for the query.", 520, [id("research-total-sold")]), claim("indicator", "Page showed “1K+ bought in past month”.", "1K+ bought in past month", [id("indicator-0")]), claim("reviews", "12,483 reviews (not sales).", 12483, [id("review-count")])]);
    expect(r.issues.filter((i) => i.severity === "block")).toEqual([]);
    expect(r.checkedClaims).toBe(4);
  });

  it("asking price presented as a sold price → BLOCK", () => expect(codes(audit([claim("sold_price", "Sells for £26.00.", 26, [id("market-median")])]))).toContain("block:ASKING_PRICE_AS_SOLD"));
  it("review count treated as sales → BLOCK", () => expect(codes(audit([claim("sales_volume", "12483 units sold.", 12483, [id("review-count")])]))).toContain("block:REVIEWS_AS_SALES"));
  it("Google Trends treated as sales or demand → BLOCK", () => {
    expect(codes(audit([claim("sales_volume", "88 units a week.", 88, [id("trend")])]))).toContain("block:TRENDS_AS_SALES");
    expect(codes(audit([claim("demand", "Demand is strong (trend rising).", 88, [id("trend")])]))).toContain("block:TRENDS_AS_SALES");
  });
  it("Amazon 'bought' indicator exaggerated or converted into volume → BLOCK", () => {
    expect(codes(audit([claim("indicator", "Over 1,000 sold last month.", "1,000 sold", [id("indicator-0")])]))).toContain("block:INDICATOR_EXAGGERATED");
    expect(codes(audit([claim("sales_volume", "1000 sold last month.", 1000, [id("indicator-0")])]))).toContain("block:INDICATOR_EXAGGERATED");
  });
  it("competitor revenue / private figures → BLOCK", () => expect(codes(audit([claim("competitor_private", "The top seller makes £40k a month.", 40000, [id("unique-sellers")])]))).toContain("block:COMPETITOR_REVENUE_UNAVAILABLE"));
  it("unsupported or inflated sales volume → BLOCK", () => {
    expect(codes(audit([claim("sales_volume", "900 sold.", 900, [id("research-total-sold")])]))).toContain("block:UNSUPPORTED_SALES_VOLUME");
    expect(codes(audit([claim("sales_volume", "Sells 50 a day.", 50, [id("opportunity")])]))).toContain("block:UNSUPPORTED_SALES_VOLUME");
  });
  it("citations of evidence that doesn't exist and invented figures → flagged", () => {
    expect(codes(audit([claim("sold_price", "Sold price £30.00.", 30, ["p:x:made-up"])]))).toContain("block:UNGROUNDED_CLAIM");
    expect(codes(audit([claim("margin", "Margin 61%.", 61, [id("margin")])]))).toContain("caution:UNGROUNDED_CLAIM");
    expect(codes(audit([], { findings: [{ text: "Great product", evidenceIds: ["p:x:ghost"] }] }))).toContain("caution:UNGROUNDED_CLAIM");
  });
  it("stale evidence, low-confidence inference and demo data → CAUTION", () => {
    const old = dossier({ evidence: { ...dossier().evidence!, research: { ...dossier().evidence!.research!, observedAt: iso(60) }, supplier: { ...dossier().evidence!.supplier!, observedAt: iso(20) } }, isDemo: true });
    const p2 = new EvidencePool(NOW);
    const c2 = buildCase(old, p2, { now: NOW, minMarginPct: 20 });
    const r = auditRun({ results: [agent([], { subjects: [{ kind: "product", id: old.productId, title: old.title, verdict: "SELL", stance: "positive", confidence: 20, note: "", evidenceIds: [`p:${old.productId}:opportunity`] }] })], evidence: p2, cases: new Map([[old.productId, c2]]), now: NOW });
    expect(codes(r)).toEqual(expect.arrayContaining(["caution:STALE_EVIDENCE", "caution:LOW_CONFIDENCE_INFERENCE", "caution:DEMO_DATA"]));
    expect(r.issues.filter((i) => i.code === "STALE_EVIDENCE").length).toBe(2);
    expect(r.confidencePenalty).toBe(30);
  });
  it("a fabricated sales claim from an agent blocks the strong verdict end to end", async () => {
    const liar = withAgent("MARKET_ANALYST", (ctx) => {
      const c3 = ctx.caseFor(ctx.products()[0]);
      return output({ verdict: "FAVOURABLE", stance: "positive", headline: "Huge demand", subjects: [{ kind: "product", id: c3.d.productId, title: c3.d.title, verdict: "FAVOURABLE", stance: "positive", confidence: 90, note: "huge", evidenceIds: [c3.ids.demand] }], claims: [{ kind: "sales_volume", text: "Competitors sell 5000 units a month.", value: 5000, evidenceIds: [c3.ids.uniqueSellers!], subjectId: c3.d.productId }] });
    });
    const r = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { registry: liar });
    expect(r.audit!.issues.filter((i) => i.agent === "MARKET_ANALYST" && i.severity === "block").map((i) => i.code)).toEqual(expect.arrayContaining(["UNSUPPORTED_SALES_VOLUME", "UNGROUNDED_CLAIM"]));
    expect(r.core.verdict).toBe("RESEARCH_MORE");
    // and its inflated confidence was clamped to what its (inferred) evidence supports
    expect(r.results.find((x) => x.role === "MARKET_ANALYST")!.subjects[0].confidence).toBeLessThan(90);
  });
});

// ===========================================================================
// Permissions, failures, timeouts, providers
// ===========================================================================

describe("permission boundaries", () => {
  it("no agent can be defined with a forbidden or approval-required capability or an unregistered tool", () => {
    const base: AgentPolicy = { role: "MARKET_ANALYST", capabilities: ["analyse"], tools: ["getProductIntelligence"] };
    for (const c of FORBIDDEN_CAPABILITIES) expect(() => validatePolicy({ ...base, capabilities: ["analyse", c] })).toThrow(PermissionDeniedError);
    for (const c of APPROVAL_REQUIRED_CAPABILITIES) expect(() => validatePolicy({ ...base, capabilities: [c] })).toThrow(/approval/);
    expect(() => validatePolicy({ ...base, capabilities: ["teleport" as never] })).toThrow(/unknown capability/);
    expect(() => validatePolicy({ ...base, tools: ["scrapeEbay" as never] })).toThrow(/not a registered/);
    expect(() => withAgent("PROFIT_ANALYST", () => output({}), { capabilities: ["analyse", "purchase"] })).toThrow(PermissionDeniedError);
    expect(() => withAgent("RISK_ANALYST", () => output({}), { capabilities: ["analyse", "message_customer"] })).toThrow(/forbidden/);
    expect(() => defineRegistry([{ ...SPECIALIST_DEFINITIONS.PROFIT_ANALYST }, { ...SPECIALIST_DEFINITIONS.PROFIT_ANALYST }])).toThrow(/Duplicate/);
    expect(() => defineRegistry([{ ...SPECIALIST_DEFINITIONS.PROFIT_ANALYST, role: "ARBITRA_CORE" }])).toThrow(/reserved/);
    expect(() => defineRegistry([{ ...SPECIALIST_DEFINITIONS.PROFIT_ANALYST, role: "RISK_ANALYST" }])).toThrow(/doesn't match/);
  });

  it("every action request is refused — agents analyse and recommend only", () => {
    const p = AGENT_REGISTRY.get("PROFIT_ANALYST")!.policy;
    for (const c of [...FORBIDDEN_CAPABILITIES, ...APPROVAL_REQUIRED_CAPABILITIES, "analyse", "recommend"] as const) expect(() => requestAction(p, c)).toThrow(PermissionDeniedError);
    expect(() => authorize(p, "read_own_store")).toThrow(/not granted/);
    for (const def of AGENT_REGISTRY.values()) for (const c of def.policy.capabilities) expect(["analyse", "compare", "calculate", "read_evidence", "read_own_store", "recommend", "draft"]).toContain(c);
  });

  it("reading an undeclared tool fails that agent only; claiming an action fails it too", async () => {
    const snoop = withAgent("PRODUCT_HUNTER", (ctx) => {
      ctx.data(["getOwnBusinessPerformance"]); // not declared
      return output({});
    });
    const r = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { registry: snoop });
    const h = r.results.find((x) => x.role === "PRODUCT_HUNTER")!;
    expect(h.status).toBe("failed");
    expect(h.error).toMatch(/Permission denied/);
    expect(r.results.filter((x) => x.role !== "PRODUCT_HUNTER").every((x) => x.status === "completed")).toBe(true);
    expect(r.core.verdict).toBe("RESEARCH_MORE"); // critical agent failed

    const actor = withAgent("RISK_ANALYST", () => output({ headline: "Risk is fine", nextAction: { text: "I have updated your listing price to £24.99", evidenceIds: [] } }));
    const r2 = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { registry: actor });
    expect(r2.results.find((x) => x.role === "RISK_ANALYST")!.error).toMatch(/autonomous action/);
    expect(checkRecommendation("We bought 20 units").ok).toBe(false);
    expect(checkRecommendation("Arbitra has messaged the buyer").ok).toBe(false);
    expect(checkRecommendation("Consider listing at £24.99 and re-checking supplier stock.").ok).toBe(true);
  });

  it("agents can't change the shared data another agent sees", async () => {
    const vandal = withAgent("MARKET_ANALYST", (ctx) => {
      const d = ctx.products()[0];
      (d as { title: string }).title = "HACKED";
      return output({});
    });
    const ds = [dossier()];
    const r = await runFor("Should I sell the quiet pet fountain?", ds, {}, { registry: vandal });
    expect(r.results.find((x) => x.role === "MARKET_ANALYST")!.status).toBe("failed");
    expect(JSON.stringify(r)).not.toContain("HACKED");
  });
});

describe("live execution events", () => {
  it("are emitted in real order: wave → start → end for every invoked agent, never for skipped ones; core last", async () => {
    const events: import("@/lib/agents/types").AgentEvent[] = [];
    const ds = [dossier(), dossier({ productId: PID.bed, title: "Orthopaedic Dog Bed", opportunity: { score: 66, summary: "Good" } })];
    const q = "What should I sell this month?";
    const r = await orchestrate({ objective: q, plan: plan(q, ds), data: data(ds), options: { onEvent: (e) => events.push(e) } });
    const starts = events.filter((e) => e.type === "agent_start").map((e) => (e as { role: string }).role);
    const ends = events.filter((e) => e.type === "agent_end").map((e) => (e as { role: string }).role);
    expect(starts.sort()).toEqual(r.results.map((x) => x.role).sort());
    expect(ends.sort()).toEqual(starts.sort());
    for (const s of r.skipped) expect(starts).not.toContain(s.role);
    for (const role of starts) {
      const iStart = events.findIndex((e) => e.type === "agent_start" && e.role === role);
      const iEnd = events.findIndex((e) => e.type === "agent_end" && e.role === role);
      const iWave = events.findIndex((e) => e.type === "wave" && e.roles.includes(role as never));
      expect(iWave).toBeGreaterThanOrEqual(0);
      expect(iWave).toBeLessThan(iStart);
      expect(iStart).toBeLessThan(iEnd);
    }
    // the lead finishes before wave 2 starts (shortlist first), the auditor runs after everyone
    const leadEnd = events.findIndex((e) => e.type === "agent_end" && e.role === "PRODUCT_HUNTER");
    const firstWave2 = events.findIndex((e) => e.type === "agent_start" && e.wave === 2);
    if (firstWave2 >= 0) expect(leadEnd).toBeLessThan(firstWave2);
    const auditStart = events.findIndex((e) => e.type === "agent_start" && e.role === "EVIDENCE_AUDITOR");
    const lastSpecialistEnd = Math.max(...events.map((e, i) => (e.type === "agent_end" && e.role !== "EVIDENCE_AUDITOR" ? i : -1)));
    expect(auditStart).toBeGreaterThan(lastSpecialistEnd);
    expect(events[events.length - 1].type).toBe("core");
  });

  it("a throwing listener never breaks a run", async () => {
    const q = "Should I sell the quiet pet fountain?";
    const r = await orchestrate({ objective: q, plan: plan(q, [dossier()]), data: data([dossier()]), options: { onEvent: () => { throw new Error("socket closed"); } } });
    expect(r.status).toBe("completed");
    expect(r.core.verdict).toBe("SELL");
  });
});

describe("failure handling and providers", () => {
  it("throwing, hanging and malformed agents are isolated; the run is partial and cautious", async () => {
    const reg = defineRegistry([...Object.values(SPECIALIST_DEFINITIONS), EVIDENCE_AUDITOR].map((d) => (d.role === "MARKET_ANALYST" ? { ...d, run: () => new Promise<AgentOutput>(() => {}) } : d.role === "PROFIT_ANALYST" ? { ...d, run: () => null as unknown as AgentOutput } : d)));
    const r = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { registry: reg, timeoutMs: 60 });
    expect(r.status).toBe("partial");
    expect(r.results.find((x) => x.role === "MARKET_ANALYST")!.error).toMatch(/Timed out after 60 ms/);
    expect(r.results.find((x) => x.role === "PROFIT_ANALYST")!.error).toMatch(/no structured output/);
    expect(r.results.find((x) => x.role === "RISK_ANALYST")!.status).toBe("completed");
    expect(r.core.verdict).toBe("RESEARCH_MORE");
    expect(r.notes.join(" ")).toMatch(/failed/);
  });

  it("runs independent agents concurrently but within the limit", async () => {
    let active = 0;
    let peak = 0;
    const slow: AgentDefinition = { ...SPECIALIST_DEFINITIONS.MARKET_ANALYST, run: async () => { active++; peak = Math.max(peak, active); await new Promise((res) => setTimeout(res, 20)); active--; return output({}); } };
    const task: AgentTask = { objective: "x", intent: "PRODUCT_VERDICT", mode: "assess", productIds: [], sellerKeys: [], wave: 1, summary: "s" };
    const env = { plan: plan("x", []), data: data([]) };
    const jobs = Array.from({ length: 6 }, () => ({ def: slow, task, ctx: new AgentContext(slow.policy, task, env) }));
    const out = await runJobs(jobs, { concurrency: 2 });
    expect(out.every((o) => o.result.status === "completed")).toBe(true);
    expect(peak).toBe(2);
  });

  it("an optional local model may phrase the verdict only if fully grounded", async () => {
    const grounded: AnalystLanguageProvider = { id: "ollama", label: "Local model", local: true, isConfigured: () => true, narrate: async (i) => `In short: ${i.headline}` };
    const ok = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { provider: grounded });
    expect(ok.provider.id).toBe("ollama");
    expect(ok.provider.narrative).toMatch(/In short/);
    const actor: AnalystLanguageProvider = { ...grounded, narrate: async () => "I have ordered stock for you." };
    const bad = await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { provider: actor });
    expect(bad.provider.narrative).toBeNull();
    expect(bad.notes.join(" ")).toMatch(/rejected/);
    const off: AnalystLanguageProvider = { ...grounded, isConfigured: () => false };
    expect((await runFor("Should I sell the quiet pet fountain?", [dossier()], {}, { provider: off })).provider.id).toBe("deterministic");
  });

  it("listing / creative agents produce drafts only and say so", async () => {
    const r = await runFor("Give me a full listing review for the quiet pet fountain", [dossier()], { listings: [listingBrief(PID.fountain)], creative: [creativeBrief(PID.fountain)] }, { contextProductIds: [PID.fountain] });
    const roles = r.results.map((x) => x.role);
    expect(roles).toEqual(expect.arrayContaining(["LISTING_ANALYST", "PSYCHOLOGY_ANALYST"]));
    for (const x of r.results.filter((y) => y.role === "LISTING_ANALYST" || y.role === "CREATIVE_ANALYST")) expect(x.capabilitiesUsed).toContain("draft");
    expect(JSON.stringify(r)).not.toMatch(/published to eBay|updated your listing/i);
  });
});
