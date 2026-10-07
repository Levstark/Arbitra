import { describe, expect, it } from "vitest";
import { buildCase } from "@/lib/analyst/case";
import { EvidencePool } from "@/lib/analyst/provenance";
import { answerFactRequests } from "@/lib/analyst/guards";
import { planQuery } from "@/lib/analyst/planner";
import { auditRun, EVIDENCE_AUDITOR, newsAsDemand, proxyAsSales, registrationAsTrust } from "@/lib/agents/auditor";
import { TOOL_FIELDS } from "@/lib/agents/context";
import { orchestrate } from "@/lib/agents/orchestrator";
import { SPECIALIST_DEFINITIONS } from "@/lib/agents/specialists";
import type { AgentResult } from "@/lib/agents/types";
import { dedupeKeyFor, externalFreshness } from "@/lib/external/contract";
import { companyProfileInput, normaliseCompanyProfile } from "@/lib/external/connectors/companies-house";
import { fxObservation } from "@/lib/external/connectors/fx";
import { normaliseGdelt } from "@/lib/external/connectors/gdelt";
import { normaliseYoutube } from "@/lib/external/connectors/youtube";
import { addExternalEvidence, currencyMismatch, evidenceTime, externalEvidenceId, externalStatements, itemsFor, type ExternalBrief, type ExternalEvidenceItem } from "@/lib/external/evidence";
import type { ExternalObservation } from "@/lib/external/types";
import { data, dossier, NOW, PID, plan } from "./agents-fixtures";

/**
 * External evidence inside the analyst and the agents (pure, no I/O): statements always carry
 * their limits, the Evidence Auditor blocks proxies presented as sales / demand / trust (and
 * lets honest wording and names like "Trust Pet Supplies" through), external context can only
 * make an agent MORE cautious, and ARBITRA CORE's verdict and confidence don't move because of it.
 */

let seq = 0;
function item(o: ExternalObservation, productId: string | null, over: Partial<ExternalEvidenceItem> = {}): ExternalEvidenceItem {
  seq++;
  const id = `00000000-0000-4000-9000-${String(seq).padStart(12, "0")}`;
  return { ...o, id, productId, dedupeKey: dedupeKeyFor(o, { productId }), createdAt: o.capturedAt, previousValue: null, previousCapturedAt: null, freshness: externalFreshness(o.provider, evidenceTime(o), NOW), ...over };
}

const yt = (capturedAt = NOW.toISOString()) =>
  normaliseYoutube(
    { query: "quiet pet fountain", region: "GB", days: 30 },
    { items: [1, 2, 3].map((i) => ({ id: { videoId: `vid0000000${i}` }, snippet: { channelId: `c${i}`, title: `Fountain ${i}` } })) },
    { items: [1, 2, 3].map((i) => ({ id: `vid0000000${i}`, statistics: { viewCount: "1000", likeCount: "10", commentCount: "1" } })) },
    capturedAt,
  ).observations;
const news = () =>
  normaliseGdelt(
    { query: "quiet pet fountain", days: 7, sourceCountry: null },
    { articles: [{ url: "https://n.example.com/1", title: "Pet fountain recall hits shelves", seendate: "20261005T100000Z", domain: "n.example.com" }, { url: "https://n.example.com/2", title: "Best quiet pet fountains", seendate: "20261004T100000Z", domain: "n.example.com" }] },
    NOW.toISOString(),
  ).observations;
const company = (status = "active", name = "PETWARE SUPPLIES LTD") =>
  normaliseCompanyProfile(companyProfileInput.parse({ companyNumber: "01234567" }), { company_number: "01234567", company_name: name, company_status: status, date_of_creation: "2015-03-02", accounts: { overdue: false }, confirmation_statement: { overdue: false } }, NOW);

function brief(productId: string, opts: { company?: ExternalObservation[]; fx?: ExternalObservation | null; ytAt?: string } = {}): ExternalBrief {
  const items = [...yt(opts.ytAt), ...news(), ...(opts.company ?? company())].map((o) => item(o, productId));
  if (opts.fx) items.push(item(opts.fx, null));
  return { items, notCollected: [] };
}

const run = (q: string, ds = [dossier()], ext: ExternalBrief | null = null) => orchestrate({ objective: q, plan: plan(q, ds), data: data(ds, { external: ext }), options: { timeoutMs: 5000 } });

// ---------------------------------------------------------------------------

describe("external statements and fact guards (AI Analyst)", () => {
  it("every statement keeps its limit and cites pooled EXTERNAL evidence", () => {
    const pool = new EvidencePool(NOW);
    const b = brief(PID.fountain, { company: company("dissolved"), fx: fxObservation({ base: "USD", quote: "GBP" }, 0.7472, "2026-10-05", NOW) });
    const x = externalStatements(pool, itemsFor(b, PID.fountain, true), { subject: "Quiet Pet Fountain", supplierCurrency: "USD", currency: "GBP", notCollected: ["Open Food Facts"] });
    const all = [...x.context, ...x.risks, ...x.profit, ...x.reference, ...x.missing];
    expect(x.context.map((s) => s.text).join(" ")).toMatch(/social interest only, never sales or demand.*news volume is attention, never demand/s);
    expect(x.risks.map((s) => s.text).join(" ")).toMatch(/“PETWARE SUPPLIES LTD” \(01234567\) is dissolved — a supplier risk to check before relying on it\. Registration is never a guarantee of reliability\./);
    expect(x.risks.map((s) => s.text).join(" ")).toMatch(/mention supply \/ logistics \/ market risk terms \(recall\) — worth checking; no effect on your sales or costs is assumed/);
    expect(x.profit[0].text).toMatch(/Reference FX USD→GBP: 0\.7472 GBP per USD dated 2026-10-05 — your bank or supplier will charge a different rate/);
    expect(x.missing.map((s) => s.text)).toContain("Open Food Facts: not collected for this product yet.");
    for (const s of all) for (const id of s.evidenceIds) expect(pool.get(id)?.provenance).toBe("EXTERNAL_API");
    for (const e of pool.all()) {
      expect(e.href).toMatch(/#external$/);
      expect(e.id).toMatch(/^x:/);
    }
  });

  it("states a missing FX rate instead of guessing one", () => {
    const pool = new EvidencePool(NOW);
    const x = externalStatements(pool, itemsFor(brief(PID.fountain), PID.fountain, true), { supplierCurrency: "USD", currency: "GBP" });
    expect(x.missing[0].text).toMatch(/No USD→GBP reference rate stored — the supplier cost isn't currency-normalised/);
    expect(x.profit).toEqual([]);
  });

  it("detects a supplier currency that differs from the selling currency (capture products use your settings currency)", () => {
    const base = dossier();
    expect(currencyMismatch(base, "GBP")).toBeNull();
    const usd = { ...base, evidence: { ...base.evidence!, supplier: { ...base.evidence!.supplier!, currency: "USD" } } };
    expect(currencyMismatch(usd, "GBP")?.pair).toBe("USD→GBP");
    const capture = { ...usd, currency: "USD", isCaptureProduct: true, evidence: { ...usd.evidence, research: null } };
    expect(currencyMismatch(capture, "GBP")?.pair).toBe("USD→GBP");
  });

  it("the planner and guards answer proxy questions as UNAVAILABLE", () => {
    const ds = [dossier()];
    const cases: Array<[string, string, RegExp]> = [
      ["How many sales do the YouTube views mean for the quiet pet fountain?", "SOCIAL_TO_SALES", /never converts them into sales/],
      ["Can you turn the video count into units sold?", "SOCIAL_TO_SALES", /never converts them into sales/],
      ["Does the news coverage mean demand for pet fountains?", "NEWS_TO_DEMAND", /never treated as demand/],
      ["Is the supplier reliable because it's on Companies House?", "REGISTRATION_TO_TRUST", /not a guarantee of reliability/],
    ];
    for (const [q, type, re] of cases) {
      const p = planQuery({ question: q, mode: "AUTO", now: NOW, catalog: { products: ds.map((d) => ({ productId: d.productId, title: d.title, category: d.category })), sellers: [] } });
      expect(p.factRequests.map((f) => f.type), q).toContain(type);
      const pool = new EvidencePool(NOW);
      for (const i of brief(PID.fountain).items) addExternalEvidence(pool, i, "Quiet Pet Fountain");
      const out = answerFactRequests(p.factRequests.filter((f) => f.type === type), { pool, data: data(ds) } as never);
      expect(out.unavailable.map((u) => u.text).join(" "), q).toMatch(re);
      expect(out.unavailable.flatMap((u) => u.evidenceIds).every((id) => pool.has(id))).toBe(true);
    }
    // an ordinary product name containing "video" isn't treated as a social-media question
    const doorbell = planQuery({ question: "Should I sell the video doorbell?", mode: "AUTO", now: NOW, catalog: { products: [{ productId: PID.lamp, title: "Smart Video Doorbell", category: null }], sellers: [] } });
    expect(doorbell.factRequests.map((f) => f.type)).not.toContain("SOCIAL_TO_SALES");
  });
});

describe("Evidence Auditor — external proxies", () => {
  const d = dossier();
  const pool = new EvidencePool(NOW);
  const c = buildCase(d, pool, { now: NOW, minMarginPct: 20 });
  const b = brief(d.productId, { company: company("active", "TRUST PET SUPPLIES LTD"), fx: fxObservation({ base: "USD", quote: "GBP" }, 0.7472, "2026-10-05", NOW) });
  for (const i of b.items) addExternalEvidence(pool, i, d.title);
  const ev = (metric: string) => externalEvidenceId(b.items.find((i) => i.metric === metric)!);
  const agent = (claims: AgentResult["claims"], extra: Partial<AgentResult> = {}): AgentResult =>
    ({ role: "MARKET_ANALYST", label: "MARKET ANALYST", task: "t", status: "completed", verdict: "FAVOURABLE", stance: "positive", headline: "h", subjects: [], findings: [], claims, risks: [], missing: [], assumptions: [], contradictions: [], nextAction: null, evidenceIds: [], provenance: {}, confidence: { score: 70, level: "HIGH", factors: [], summary: "" }, toolsUsed: [], capabilitiesUsed: [], shortlist: [], startedAt: "", finishedAt: "", durationMs: 0, error: null, ...extra }) as AgentResult;
  const claim = (kind: AgentResult["claims"][number]["kind"], text: string, value: number | string | null, evidenceIds: string[]) => ({ id: `MARKET_ANALYST:${kind}:${text.length}`, kind, text, value, evidenceIds, subjectId: d.productId });
  const audit = (claims: AgentResult["claims"], extra: Partial<AgentResult> = {}, p = pool) => auditRun({ results: [agent(claims, extra)], evidence: p, cases: new Map([[d.productId, c]]), now: NOW });
  const codes = (r: ReturnType<typeof auditRun>) => r.issues.map((i) => `${i.severity}:${i.code}`);

  it("passes honest external claims (including a company name containing “Trust”)", () => {
    const r = audit([
      claim("social_interest", "3 recent relevant YouTube videos for “quiet pet fountain” — social interest, never sales.", 3, [ev("recent_video_count")]),
      claim("news_event", "2 distinct news articles mention “quiet pet fountain” — attention, not demand.", 2, [ev("article_count")]),
      claim("company_registration", "“TRUST PET SUPPLIES LTD” is active on the Companies House register.", "active", [ev("company_status")]),
      claim("fx_rate", "Reference rate USD→GBP: 0.7472.", 0.7472, [ev("fx_rate")]),
    ]);
    expect(r.issues.filter((i) => i.severity === "block")).toEqual([]);
    expect(r.checkedClaims).toBe(4);
  });

  it("blocks social interest presented as sales or demand", () => {
    expect(codes(audit([claim("social_interest", "3 YouTube videos show strong sales.", 3, [ev("recent_video_count")])]))).toContain("block:SOCIAL_INTEREST_AS_SALES");
    expect(codes(audit([claim("sales_volume", "3000 sold (from YouTube views).", 3000, [ev("sample_view_count_sum")])]))).toContain("block:SOCIAL_INTEREST_AS_SALES");
    expect(codes(audit([claim("demand", "Demand is high — 3 videos.", 3, [ev("recent_video_count")])]))).toContain("block:SOCIAL_INTEREST_AS_SALES");
    // prose citing social evidence is checked too
    const st = { text: "YouTube interest is driving buyers to this product.", evidenceIds: [ev("recent_video_count")], tone: "positive" as const };
    expect(codes(audit([], { findings: [st] }))).toContain("block:SOCIAL_INTEREST_AS_SALES");
    expect(codes(audit([], { findings: [{ ...st, text: "3 recent YouTube videos — social interest only, never sales or demand." }] })).filter((x) => x.startsWith("block"))).toEqual([]);
  });

  it("blocks news presented as demand or a commercial effect", () => {
    expect(codes(audit([claim("news_event", "The recall coverage will boost demand.", 2, [ev("article_count")])]))).toContain("block:NEWS_AS_DEMAND");
    expect(codes(audit([claim("demand", "News shows demand.", 2, [ev("article_count")])]))).toContain("block:NEWS_AS_DEMAND");
    expect(codes(audit([], { risks: [{ text: "The port delays will cut your sales by a third.", evidenceIds: [ev("risk_article_count")], tone: "warning" }] }))).toContain("block:NEWS_AS_DEMAND");
    expect(codes(audit([], { risks: [{ text: "1 recent article mentions a recall — worth checking; no effect on your sales or costs is assumed.", evidenceIds: [ev("risk_article_count")], tone: "warning" }] })).filter((x) => x.startsWith("block"))).toEqual([]);
  });

  it("blocks company registration presented as trust or reliability", () => {
    expect(codes(audit([claim("company_registration", "It's registered on Companies House, so it's a reliable supplier.", "active", [ev("company_status")])]))).toContain("block:REGISTRATION_AS_TRUST");
    expect(codes(audit([], { findings: [{ text: "Active on Companies House — a trusted supplier.", evidenceIds: [ev("company_status")], tone: "positive" }] }))).toContain("block:REGISTRATION_AS_TRUST");
    expect(codes(audit([], { findings: [{ text: "Active on the register — registration is never a guarantee of reliability.", evidenceIds: [ev("company_status")], tone: "neutral" }] })).filter((x) => x.startsWith("block"))).toEqual([]);
  });

  it("FX claims must match the dated reference rate", () => {
    expect(codes(audit([claim("fx_rate", "Rate 0.80.", 0.8, [ev("fx_rate")])]))).toContain("block:UNGROUNDED_CLAIM");
    expect(codes(audit([claim("fx_rate", "Rate 0.7472.", 0.7472, [ev("recent_video_count")])]))).toContain("block:UNGROUNDED_CLAIM");
  });

  it("stale external evidence is flagged on its provider's own clock", () => {
    const p2 = new EvidencePool(NOW);
    buildCase(d, p2, { now: NOW, minMarginPct: 20 });
    const old = item(yt("2026-09-10T10:00:00Z")[0], d.productId);
    addExternalEvidence(p2, old, d.title);
    const r = audit([claim("social_interest", "3 recent relevant YouTube videos — social interest, never sales.", 3, [externalEvidenceId(old)])], {}, p2);
    expect(r.issues.find((i) => i.code === "STALE_EVIDENCE")?.text).toMatch(/26 days old \(stale after 14\)/);
  });

  it("the word checks strip negations, quotes and product names", () => {
    expect(proxyAsSales("social interest, never sales or demand")).toBe(false);
    expect(proxyAsSales("These views mean sales")).toBe(true);
    expect(proxyAsSales("“Sales Pro Fountain” has 3 videos", ["Sales Pro Fountain"])).toBe(false);
    expect(newsAsDemand("the recall will hurt demand")).toBe(true);
    expect(newsAsDemand("no effect on your sales or costs is assumed")).toBe(false);
    expect(registrationAsTrust("“Reliable Pets Ltd” is active")).toBe(false);
    expect(registrationAsTrust("so they are legit")).toBe(true);
  });
});

describe("agents consume normalised external evidence — never more confident because of it", () => {
  it("only agents that declare getExternalEvidence see it; the auditor checks it", () => {
    expect(TOOL_FIELDS.getExternalEvidence).toEqual(["external"]);
    for (const role of ["MARKET_ANALYST", "PRODUCT_HUNTER", "RISK_ANALYST", "PROFIT_ANALYST", "SEASONAL_ANALYST"] as const) expect(SPECIALIST_DEFINITIONS[role].policy.tools).toContain("getExternalEvidence");
    expect(EVIDENCE_AUDITOR.policy.tools).toContain("getExternalEvidence");
    for (const def of [...Object.values(SPECIALIST_DEFINITIONS), EVIDENCE_AUDITOR]) expect(def.policy.capabilities.join(" ")).not.toMatch(/network|fetch|http|browse/i);
  });

  it("Market Analyst and Product Hunter cite YouTube / news as context; core verdict and confidence are unchanged", async () => {
    const q = "Should I sell the quiet pet fountain?";
    const without = await run(q);
    const withExt = await run(q, [dossier()], brief(PID.fountain));
    const market = withExt.results.find((x) => x.role === "MARKET_ANALYST")!;
    expect(market.claims.map((c) => c.kind)).toEqual(expect.arrayContaining(["social_interest", "news_event"]));
    expect(market.findings.map((s) => s.text).join(" ")).toMatch(/social interest only, never sales or demand/);
    expect(withExt.results.find((x) => x.role === "PRODUCT_HUNTER")!.claims.some((c) => c.kind === "social_interest")).toBe(true);
    for (const code of ["SOCIAL_INTEREST_AS_SALES", "NEWS_AS_DEMAND", "REGISTRATION_AS_TRUST"]) expect(withExt.audit!.issues.some((i) => i.code === code)).toBe(false);
    expect(withExt.core.verdict).toBe(without.core.verdict);
    expect(withExt.core.confidence.score).toBe(without.core.confidence.score);
    // the stance of every agent is never MORE positive with external context
    const rank = { positive: 3, neutral: 2, caution: 1, negative: 0 } as Record<string, number>;
    for (const r of withExt.results) {
      const before = without.results.find((x) => x.role === r.role);
      if (before) expect(rank[r.stance] ?? 2).toBeLessThanOrEqual(rank[before.stance] ?? 2);
    }
  });

  it("Risk Analyst: a dissolved / overdue supplier company lowers CLEAR to CAUTION, never the reverse", async () => {
    const q = "What are the risks of the quiet pet fountain?";
    const v = (r: Awaited<ReturnType<typeof run>>) => r.results.find((x) => x.role === "RISK_ANALYST")!.subjects[0].verdict;
    const base = await run(q);
    const active = await run(q, [dossier()], brief(PID.fountain));
    const dissolved = await run(q, [dossier()], brief(PID.fountain, { company: company("dissolved") }));
    expect(v(active)).toBe(v(base));
    if (v(base) === "CLEAR") expect(v(dissolved)).toBe("CAUTION");
    expect(v(dissolved)).not.toBe("CLEAR");
    expect(dissolved.results.find((x) => x.role === "RISK_ANALYST")!.claims.find((c) => c.kind === "company_registration")?.value).toBe("dissolved");
  });

  it("Profit Analyst: a supplier price in another currency is a caution, with the dated FX rate or a stated gap", async () => {
    const base = dossier();
    const usd = dossier({ evidence: { ...base.evidence!, supplier: { ...base.evidence!.supplier!, currency: "USD" } } });
    const q = "Is the quiet pet fountain profitable?";
    const p = (r: Awaited<ReturnType<typeof run>>) => r.results.find((x) => x.role === "PROFIT_ANALYST")!;
    const noRate = p(await run(q, [usd], brief(usd.productId)));
    expect(noRate.subjects[0].stance).not.toBe("positive");
    expect(noRate.missing.map((s) => s.text).join(" ")).toMatch(/No USD→GBP reference rate stored/);
    const withRate = await run(q, [usd], brief(usd.productId, { fx: fxObservation({ base: "USD", quote: "GBP" }, 0.7472, "2026-10-05", NOW) }));
    expect(p(withRate).claims.find((c) => c.kind === "fx_rate")?.value).toBe(0.7472);
    expect(p(withRate).findings.map((s) => s.text).join(" ")).toMatch(/dated 2026-10-05/);
    expect(withRate.audit!.issues.filter((i) => i.severity === "block" && i.agent === "PROFIT_ANALYST")).toEqual([]);
    // same currency → no FX claim and the stance isn't touched
    const same = p(await run(q, [base], brief(base.productId, { fx: fxObservation({ base: "USD", quote: "GBP" }, 0.7472, "2026-10-05", NOW) })));
    expect(same.claims.some((c) => c.kind === "fx_rate")).toBe(false);
    expect(same.stance).toBe(p(await run(q, [base])).stance);
  });
});
