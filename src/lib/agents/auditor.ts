import { confidenceLevelForScore } from "@/lib/intelligence/core";
import type { ProductCase } from "@/lib/analyst/case";
import { ungroundedNumbers } from "@/lib/analyst/guards";
import { ageInDays } from "@/lib/analyst/provenance";
import { SALE_BASIS_LABEL } from "@/lib/analyst/dossier";
import type { EvidenceRef, Statement } from "@/lib/analyst/types";
import type { AgentContext, AgentDefinition } from "./context";
import { inferredShareOf } from "./specialists";
import { isCompanyEvidence, isExternalEvidence, isFxEvidence, isNewsEvidence, isSocialEvidence } from "@/lib/external/evidence";
import type { AgentClaim, AgentResult, AgentRole, AuditIssue, AuditIssueCode, AuditReport, AuditSeverity } from "./types";
import { AGENT_LABELS } from "./types";

/**
 * EVIDENCE AUDITOR (pure). Independently re-checks every specialist's claims against the
 * evidence that actually exists — it never trusts an agent's wording. It detects asking prices
 * presented as sold prices, review counts / Google Trends / page indicators treated as sales,
 * competitor revenue (which Arbitra can never know), unsupported or mismatched sales volumes,
 * citations of evidence that doesn't exist, stale evidence, low-confidence inference,
 * contradictory observations, demo data and incomplete demand evidence behind a positive call.
 * Blocking issues stop ARBITRA CORE from giving a positive verdict; cautions lower confidence.
 */

export const AUDIT_RULES = {
  /** Days after which a source is stale for a buying decision. */
  staleDays: { research: 30, supplier: 7, trend: 45 },
  /** External evidence goes stale on the provider's own clock (FX rates after 3 days, news after 7…). */
  externalStaleDays: { external_social: 14, external_news: 7, external_company: 90, external_fx: 3, external_product: 365, external_reviews: 30 } as Record<string, number>,
  lowConfidence: 40,
  highInferredShare: 0.7,
  cautionPenalty: 10,
  maxCautionPenalty: 30,
  blockPenalty: 25,
} as const;

const SOLD_PRICE_KEYS = [":research-avg-sold"];
const ASKING_KEYS = [":market-median", ":market-lowest", ":listings-median", ":listings-lowest"];
const VOLUME_KEYS = [":research-total-sold", ":own-units", ":own-units30"];
const OWN_VOLUME = /^own:(units|velocity|monthly|product:\d+)$/;
/** Sold-price bases: Product Research average sold price, or the median of matched eBay sales you captured. */
const SOLD_BASES = new Set<string>([SALE_BASIS_LABEL.research_sold, SALE_BASIS_LABEL.observed_sold]);

const endsWithAny = (id: string, keys: string[]) => keys.some((k) => id.endsWith(k));
export const isSoldPriceEvidence = (e: EvidenceRef) => endsWithAny(e.id, SOLD_PRICE_KEYS) || (e.id.endsWith(":sale-price") && SOLD_BASES.has(e.source)) || e.id === "own:asp";
export const isAskingPriceEvidence = (e: EvidenceRef) => endsWithAny(e.id, ASKING_KEYS) || (e.id.endsWith(":sale-price") && !SOLD_BASES.has(e.source) && e.provenance !== "USER_SUPPLIED");
export const isSalesVolumeEvidence = (e: EvidenceRef) => endsWithAny(e.id, VOLUME_KEYS) || OWN_VOLUME.test(e.id);
const isReviewEvidence = (e: EvidenceRef) => e.kind === "reviews";
const isTrendEvidence = (e: EvidenceRef) => e.kind === "trend";
const isIndicatorEvidence = (e: EvidenceRef) => e.kind === "indicator";
const isSoldDemandEvidence = (e: EvidenceRef) => (e.id.endsWith(":sales-evidence") && e.provenance !== "UNAVAILABLE" && e.provenance !== "INFERRED") || e.kind === "research" || isSalesVolumeEvidence(e);

/**
 * Text checks for external proxies. Negated clauses ("never sales", "not demand", "isn't a
 * guarantee") are removed first so honest disclaimers don't trip the rule; whatever remains must
 * not present social interest / news as sales or demand, or registration as trustworthiness.
 */
export function stripNegations(text: string, context: string[] = []): string {
  let t = text;
  // names and queries are context, not claims ("Hampshire Trust Ltd", "storage units")
  for (const c of context) if (c) t = t.split(c).join(" ");
  return t
    .replace(/[“"][^”"]*[”"]/g, " ")
    .toLowerCase()
    .replace(/\b(never|not|no|isn't|is not|aren't|are not|doesn't|does not|don't|do not|without|nor|rather than|instead of)\b[^.;:,—–()]*/g, " ");
}
const SALES_WORDS = /\b(sales|sold|selling|sells|sell-through|buyers|purchases|purchased|orders|units|demand|revenue|bestseller|best-seller)\b/;
const EFFECT_WORDS = /\b(boost|boosts|boosted|increase|increases|increased|drive|drives|driving|raise|raises|lift|lifts|hurt|hurts|cut|cuts|reduce|reduces|surge|surges|spike|spikes)\b[^.;]*\b(sales|demand|revenue|orders|buyers)\b/;
const TRUST_WORDS = /\b(reliable|reliability|trustworthy|trusted|trust|legit|legitimate|guarantee|guaranteed|guarantees|safe supplier|verified supplier|reputable|dependable|quality supplier)\b/;
export const proxyAsSales = (text: string, context: string[] = []) => SALES_WORDS.test(stripNegations(text, context));
export const newsAsDemand = (text: string, context: string[] = []) => {
  const t = stripNegations(text, context);
  return EFFECT_WORDS.test(t) || SALES_WORDS.test(t);
};
export const registrationAsTrust = (text: string, context: string[] = []) => TRUST_WORDS.test(stripNegations(text, context));

export interface AuditInput {
  results: readonly AgentResult[];
  /** Everything the agents' tools produced (merged evidence pools). */
  evidence: { get(id: string): EvidenceRef | undefined; has(id: string): boolean };
  /** Phase 6 case files of the products in focus (contradictions, demand availability, demo). */
  cases: ReadonlyMap<string, ProductCase>;
  now: Date;
}

export function auditRun(input: AuditInput): AuditReport {
  const issues: AuditIssue[] = [];
  const R = AUDIT_RULES;
  const add = (code: AuditIssueCode, severity: AuditSeverity, text: string, o: { agent?: AgentRole | null; claimId?: string | null; subjectId?: string | null; evidenceIds?: string[] } = {}) => {
    const key = `${code}|${o.agent ?? ""}|${o.claimId ?? ""}|${o.subjectId ?? ""}`;
    const existing = issues.find((i) => `${i.code}|${i.agent ?? ""}|${i.claimId ?? ""}|${i.subjectId ?? ""}` === key);
    if (existing) {
      // the same problem found twice keeps the stricter finding (a caution never hides a block)
      if (severity === "block" && existing.severity !== "block") Object.assign(existing, { severity, text });
      return;
    }
    issues.push({ code, severity, agent: o.agent ?? null, claimId: o.claimId ?? null, subjectId: o.subjectId ?? null, text, evidenceIds: (o.evidenceIds ?? []).filter((id) => input.evidence.has(id)) });
  };
  const completed = input.results.filter((r) => r.status === "completed" && r.role !== "EVIDENCE_AUDITOR" && r.role !== "ARBITRA_CORE");
  const titles = [...input.cases.values()].map((c) => c.d.title);
  let checkedClaims = 0;

  for (const r of input.results.filter((x) => x.status === "failed" && x.role !== "EVIDENCE_AUDITOR")) {
    add("AGENT_FAILED", "caution", `${AGENT_LABELS[r.role]} failed (${r.error ?? "unknown error"}) — its view is missing from this decision.`, { agent: r.role });
  }

  for (const r of completed) {
    const label = AGENT_LABELS[r.role];
    // ---- 1. claims ----
    for (const c of r.claims) {
      checkedClaims++;
      auditClaim(c, r.role, label);
    }
    // ---- 2. every cited id must exist ----
    const statements: Statement[] = [...r.findings, ...r.risks, ...r.missing, ...(r.nextAction ? [r.nextAction] : [])];
    const dangling = [...new Set([...statements.flatMap((s) => s.evidenceIds), ...r.subjects.flatMap((s) => s.evidenceIds)])].filter((id) => !input.evidence.has(id));
    if (dangling.length) add("UNGROUNDED_CLAIM", "caution", `${label} cited evidence that doesn't exist (${dangling.slice(0, 3).join(", ")}) — those statements are not grounded.`, { agent: r.role });
    // ---- 2b. prose built on external proxies must keep their limits ----
    statements.forEach((st, n) => {
      const ev = st.evidenceIds.map((id) => input.evidence.get(id)).filter((e): e is EvidenceRef => Boolean(e));
      const o = { agent: r.role, claimId: `stmt:${n}`, evidenceIds: st.evidenceIds };
      const ctxText = [...titles, ...ev.map((e) => e.subject ?? "")];
      if (ev.some(isSocialEvidence) && !ev.some(isSoldDemandEvidence) && proxyAsSales(st.text, ctxText)) add("SOCIAL_INTEREST_AS_SALES", "block", `${label} presented YouTube social interest as sales or demand (“${st.text}”).`, o);
      if (ev.some(isNewsEvidence) && !ev.some(isSoldDemandEvidence) && newsAsDemand(st.text, ctxText)) add("NEWS_AS_DEMAND", "block", `${label} presented news attention as demand or a commercial effect (“${st.text}”).`, o);
      if (ev.some(isCompanyEvidence) && registrationAsTrust(st.text, ctxText)) add("REGISTRATION_AS_TRUST", "block", `${label} presented company registration as reliability or trust (“${st.text}”).`, o);
    });
    // ---- 3. confidence vs inference behind a positive call ----
    for (const s of r.subjects) {
      if (s.stance !== "positive") continue;
      const ev = s.evidenceIds.map((id) => input.evidence.get(id)).filter((e): e is EvidenceRef => Boolean(e));
      const share = ev.length ? inferredShareOf(ev) : 1;
      if (s.confidence < R.lowConfidence || share >= R.highInferredShare) {
        add("LOW_CONFIDENCE_INFERENCE", "caution", `${label}'s ${s.verdict ?? "positive"} call on “${s.title}” rests on ${share >= R.highInferredShare ? `${Math.round(share * 100)}% inferred evidence` : `low confidence (${s.confidence}/100)`}.`, { agent: r.role, subjectId: s.id, evidenceIds: s.evidenceIds });
      }
    }
  }

  // ---- 4. per product: demand behind positive calls, contradictions, staleness, demo ----
  for (const [productId, c] of input.cases) {
    const d = c.d;
    const positive = completed.filter((r) => r.subjects.some((s) => s.id === productId && s.stance === "positive"));
    const demandIncomplete = d.historicalSalesUnavailable || d.scores.demand.score === null || d.salesEvidence === "estimated";
    if (demandIncomplete && positive.length) {
      add("DEMAND_EVIDENCE_INCOMPLETE", "block", `Demand evidence for “${d.title}” is incomplete (${d.historicalSalesUnavailable ? "HISTORICAL SALES DATA UNAVAILABLE" : d.salesEvidence === "estimated" ? "only a labelled estimate" : "demand not scored"}) while ${positive.map((r) => AGENT_LABELS[r.role]).join(", ")} ${positive.length === 1 ? "is" : "are"} positive — a positive verdict needs sold-data demand.`, { subjectId: productId, evidenceIds: [c.ids.salesAvailability, c.ids.demand] });
    }
    for (const x of c.contradictions) add("CONTRADICTORY_OBSERVATIONS", "caution", `“${d.title}”: ${x.a.text} vs ${x.b.text}. ${x.resolution}`, { subjectId: productId, claimId: x.key, evidenceIds: [...x.a.evidenceIds, ...x.b.evidenceIds] });
    const stale = (id: string | null, days: number, what: string) => {
      const e = id ? input.evidence.get(id) : undefined;
      const age = e ? ageInDays(e.observedAt, input.now) : null;
      if (e && age !== null && age > days) add("STALE_EVIDENCE", "caution", `${what} for “${d.title}” is ${Math.round(age)} days old (stale after ${days}).`, { subjectId: productId, claimId: `stale:${what}`, evidenceIds: [e.id] });
    };
    stale(c.ids.researchSellThrough ?? c.ids.researchAvgSold ?? c.ids.researchTotalSold, R.staleDays.research, "eBay Product Research");
    stale(c.ids.supplierStock ?? c.ids.supplierDelivery, R.staleDays.supplier, "The supplier capture");
    stale(c.ids.trend, R.staleDays.trend, "The Google Trends export");
    if (d.isDemo) add("DEMO_DATA", "caution", `“${d.title}” is analysed with DEMO data — never real market evidence.`, { subjectId: productId, evidenceIds: [c.ids.opportunity] });
  }

  const blocks = issues.filter((i) => i.severity === "block").length;
  const cautions = issues.length - blocks;
  return {
    status: blocks ? "BLOCK" : cautions ? "CAUTION" : "PASS",
    issues,
    checkedClaims,
    checkedAgents: completed.length,
    confidencePenalty: penaltyFor(issues),
  };

  function auditClaim(c: AgentClaim, role: AgentRole, label: string) {
    const o = { agent: role, claimId: c.id, subjectId: c.subjectId, evidenceIds: c.evidenceIds };
    const ev = c.evidenceIds.map((id) => input.evidence.get(id)).filter((e): e is EvidenceRef => Boolean(e));
    const missingIds = c.evidenceIds.filter((id) => !input.evidence.has(id));
    const critical = c.kind === "sold_price" || c.kind === "sales_volume" || c.kind === "demand" || c.kind === "competitor_private";
    if (c.kind === "competitor_private") {
      add("COMPETITOR_REVENUE_UNAVAILABLE", "block", `${label} claimed a competitor's private figures (“${c.text}”) — competitor revenue, sales and profit are unavailable to Arbitra.`, o);
      return;
    }
    if (!c.evidenceIds.length || missingIds.length === c.evidenceIds.length) {
      add("UNGROUNDED_CLAIM", critical ? "block" : "caution", `${label}: “${c.text}” cites no existing evidence.`, o);
      return;
    }
    if (missingIds.length) add("UNGROUNDED_CLAIM", "caution", `${label}: “${c.text}” cites missing evidence (${missingIds.join(", ")}).`, o);
    // numbers in the claim text must come from its own evidence
    // (titles, queries and field names are context, not figures — product names like "12.5 Inch" mustn't trip the check)
    const sources = ev.flatMap((e) => [e.display, String(e.value ?? ""), e.subject ?? "", e.field, e.source]);
    const bad = ungroundedNumbers(c.text, sources);
    if (bad.length) add("UNGROUNDED_CLAIM", critical ? "block" : "caution", `${label}: “${c.text}” contains figures not in its evidence (${bad.join(", ")}).`, o);

    switch (c.kind) {
      case "sold_price": {
        const sold = ev.filter(isSoldPriceEvidence);
        if (!sold.length) {
          if (ev.some(isAskingPriceEvidence)) add("ASKING_PRICE_AS_SOLD", "block", `${label} presented an ASKING price as a sold price (“${c.text}”).`, o);
          else add("UNGROUNDED_CLAIM", "block", `${label}: sold price “${c.text}” has no sold-price evidence.`, o);
        } else if (typeof c.value === "number" && !sold.some((e) => typeof e.value === "number" && Math.abs(e.value - (c.value as number)) < 0.005)) {
          add("UNGROUNDED_CLAIM", "block", `${label}: sold price ${c.value} doesn't match the evidence (${sold.map((e) => e.display).join(", ")}).`, o);
        }
        break;
      }
      case "sales_volume": {
        const vol = ev.filter(isSalesVolumeEvidence);
        if (!vol.length) {
          if (ev.some(isReviewEvidence)) add("REVIEWS_AS_SALES", "block", `${label} treated a review count as sales (“${c.text}”).`, o);
          else if (ev.some(isTrendEvidence)) add("TRENDS_AS_SALES", "block", `${label} treated Google Trends search interest as sales (“${c.text}”).`, o);
          else if (ev.some(isSocialEvidence)) add("SOCIAL_INTEREST_AS_SALES", "block", `${label} turned YouTube views / videos into a sales volume (“${c.text}”).`, o);
          else if (ev.some(isNewsEvidence)) add("NEWS_AS_DEMAND", "block", `${label} turned news volume into a sales volume (“${c.text}”).`, o);
          else if (ev.some(isIndicatorEvidence)) add("INDICATOR_EXAGGERATED", "block", `${label} turned page indicator text into a sales volume (“${c.text}”).`, o);
          else add("UNSUPPORTED_SALES_VOLUME", "block", `${label}: sales volume “${c.text}” isn't backed by sold data (eBay Product Research totals or your own orders).`, o);
        } else if (typeof c.value !== "number" || !vol.some((e) => e.value === c.value)) {
          add("UNSUPPORTED_SALES_VOLUME", "block", `${label}: claimed volume ${String(c.value)} doesn't match the evidence (${vol.map((e) => e.display).join(", ")}).`, o);
        }
        break;
      }
      case "demand": {
        if (c.value === null) break; // "demand unavailable" is an honest statement
        if (!ev.some(isSoldDemandEvidence)) {
          if (ev.some(isTrendEvidence)) add("TRENDS_AS_SALES", "block", `${label} treated Google Trends interest as demand (“${c.text}”).`, o);
          else if (ev.some(isSocialEvidence)) add("SOCIAL_INTEREST_AS_SALES", "block", `${label} treated YouTube social interest as demand (“${c.text}”).`, o);
          else if (ev.some(isNewsEvidence)) add("NEWS_AS_DEMAND", "block", `${label} treated news attention as demand (“${c.text}”).`, o);
          else if (ev.some(isReviewEvidence)) add("REVIEWS_AS_SALES", "block", `${label} treated reviews as demand (“${c.text}”).`, o);
          else if (ev.some(isIndicatorEvidence)) add("INDICATOR_EXAGGERATED", "block", `${label} treated page indicator text as demand (“${c.text}”).`, o);
          else add("LOW_CONFIDENCE_INFERENCE", "caution", `${label}: demand “${c.text}” rests only on Arbitra's derived scores, not sold data.`, o);
        }
        break;
      }
      case "indicator": {
        const ind = ev.filter(isIndicatorEvidence);
        if (!ind.length || typeof c.value !== "string" || !ind.some((e) => e.value === c.value)) add("INDICATOR_EXAGGERATED", "block", `${label} changed or exaggerated a page indicator (“${c.text}”) — indicators are kept as the exact text seen.`, o);
        break;
      }
      case "asking_price": {
        if (!ev.some(isAskingPriceEvidence) && ev.some(isSoldPriceEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label} labelled a sold price as an asking price (“${c.text}”).`, o);
        break;
      }
      case "search_interest": {
        if (!ev.some(isTrendEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label}: search interest “${c.text}” has no Google Trends evidence.`, o);
        break;
      }
      case "reviews": {
        if (!ev.some(isReviewEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label}: review claim “${c.text}” has no captured review evidence.`, o);
        break;
      }
      case "social_interest": {
        if (!ev.some(isSocialEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label}: social-interest claim “${c.text}” has no YouTube evidence.`, o);
        else if (proxyAsSales(c.text, titles)) add("SOCIAL_INTEREST_AS_SALES", "block", `${label} presented social interest as sales or demand (“${c.text}”).`, o);
        else if (typeof c.value === "number" && !ev.some((e) => e.value === c.value)) add("UNGROUNDED_CLAIM", "caution", `${label}: social-interest figure ${c.value} doesn't match its evidence.`, o);
        break;
      }
      case "news_event": {
        if (!ev.some(isNewsEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label}: news claim “${c.text}” has no news evidence.`, o);
        else if (newsAsDemand(c.text, titles)) add("NEWS_AS_DEMAND", "block", `${label} presented news as demand or a commercial effect (“${c.text}”).`, o);
        break;
      }
      case "company_registration": {
        if (!ev.some(isCompanyEvidence)) add("UNGROUNDED_CLAIM", "caution", `${label}: company claim “${c.text}” has no Companies House evidence.`, o);
        else if (registrationAsTrust(c.text, titles)) add("REGISTRATION_AS_TRUST", "block", `${label} presented company registration as reliability or trust (“${c.text}”).`, o);
        else if (typeof c.value === "string" && !ev.some((e) => e.value === c.value)) add("UNGROUNDED_CLAIM", "caution", `${label}: company status “${c.value}” doesn't match the register evidence.`, o);
        break;
      }
      case "fx_rate": {
        const fx = ev.filter(isFxEvidence);
        if (!fx.length) add("UNGROUNDED_CLAIM", "block", `${label}: FX rate “${c.text}” has no reference-rate evidence.`, o);
        else if (typeof c.value === "number" && !fx.some((e) => typeof e.value === "number" && Math.abs(e.value - (c.value as number)) < 1e-9)) add("UNGROUNDED_CLAIM", "block", `${label}: FX rate ${c.value} doesn't match the reference rate (${fx.map((e) => e.display).join(", ")}).`, o);
        break;
      }
      default:
        break;
    }
    // external evidence goes stale on its provider's own clock
    for (const e of ev.filter(isExternalEvidence)) {
      const days = R.externalStaleDays[e.kind];
      const age = ageInDays(e.observedAt, input.now);
      if (days !== undefined && age !== null && age > days) add("STALE_EVIDENCE", "caution", `${label} relied on ${e.source.split(" — ")[0]} evidence that is ${Math.round(age)} days old (stale after ${days}) — “${c.text}”.`, { ...o, claimId: `stale-ext:${e.id}` });
    }
  }
}

/** Confidence points removed for a set of issues. */
export function penaltyFor(issues: readonly AuditIssue[]): number {
  const R = AUDIT_RULES;
  const cautions = issues.filter((i) => i.severity === "caution").length;
  const blocked = issues.some((i) => i.severity === "block");
  return Math.min(R.maxCautionPenalty, cautions * R.cautionPenalty) + (blocked ? R.blockPenalty : 0);
}

/** Issues that concern one subject (its own plus run-wide ones). */
export function issuesFor(report: AuditReport | null, subjectId: string): AuditIssue[] {
  if (!report) return [];
  return report.issues.filter((i) => i.subjectId === subjectId || i.subjectId === null);
}

export const EVIDENCE_AUDITOR: AgentDefinition = {
  role: "EVIDENCE_AUDITOR",
  critical: false,
  policy: { role: "EVIDENCE_AUDITOR", capabilities: ["analyse", "read_evidence"], tools: ["getProductIntelligence", "getImportedEvidence", "getBrowserEvidence", "getExternalEvidence"] },
  run(ctx: AgentContext) {
    const peers = ctx.peerResults();
    const products = ctx.products();
    ctx.data(["getImportedEvidence", "getBrowserEvidence", "getExternalEvidence"]);
    const cases = new Map(products.map((d) => [d.productId, ctx.caseFor(d)] as const));
    const audit = auditRun({ results: peers, evidence: ctx.pool, cases, now: ctx.now });
    const blocks = audit.issues.filter((i) => i.severity === "block");
    const findings: Statement[] = audit.issues.map((i) => ({ text: `${i.severity === "block" ? "BLOCK" : "CAUTION"} · ${i.code.replace(/_/g, " ")}: ${i.text}`, evidenceIds: i.evidenceIds, tone: i.severity === "block" ? "negative" : "warning" }));
    if (!findings.length) findings.push({ text: `Checked ${audit.checkedClaims} claim${audit.checkedClaims === 1 ? "" : "s"} from ${audit.checkedAgents} agent${audit.checkedAgents === 1 ? "" : "s"} — every one is backed by existing evidence of the right kind.`, evidenceIds: [], tone: "positive" });
    const subjects = products.map((d) => {
      const own = audit.issues.filter((i) => i.subjectId === d.productId);
      const b = own.some((i) => i.severity === "block");
      return { kind: "product" as const, id: d.productId, title: d.title, verdict: b ? "BLOCK" : own.length ? "CAUTION" : "PASS", stance: (b ? "negative" : own.length ? "caution" : "info") as AgentResult["stance"], confidence: Math.max(0, 100 - penaltyFor(own)), note: own.length ? `${own.length} issue${own.length === 1 ? "" : "s"}: ${[...new Set(own.map((i) => i.code.replace(/_/g, " ")))].join(", ")}` : "no issues", evidenceIds: [...new Set(own.flatMap((i) => i.evidenceIds))] };
    });
    return {
      verdict: audit.status,
      stance: audit.status === "BLOCK" ? "negative" : audit.status === "CAUTION" ? "caution" : "info",
      headline: audit.status === "PASS" ? `PASS — ${audit.checkedClaims} claims checked, no unsupported conclusions` : `${audit.status} — ${blocks.length} blocking and ${audit.issues.length - blocks.length} cautionary issue${audit.issues.length - blocks.length === 1 ? "" : "s"} (−${audit.confidencePenalty} confidence)`,
      subjects,
      findings,
      claims: [],
      risks: [],
      missing: [],
      assumptions: ["The auditor re-checks claims against the stored evidence itself; it never takes an agent's wording on trust."],
      contradictions: [],
      nextAction: blocks[0] ? { text: auditFix(blocks[0].code), evidenceIds: blocks[0].evidenceIds, tone: "warning" } : null,
      confidence: { score: Math.max(0, 100 - audit.confidencePenalty), level: confidenceLevelForScore(Math.max(0, 100 - audit.confidencePenalty)), factors: [{ key: "audit", label: "Issues found", effect: -audit.confidencePenalty, detail: `${audit.issues.length} issue(s)` }], summary: `Audit ${audit.status}` },
      audit,
    };
  },
};

export function auditFix(code: AuditIssueCode): string {
  switch (code) {
    case "DEMAND_EVIDENCE_INCOMPLETE":
      return "Get sold-data demand first: import eBay Product Research for the product's search, or your own Seller Hub sales.";
    case "ASKING_PRICE_AS_SOLD":
      return "Use an average SOLD price (eBay Product Research) — asking prices aren't what buyers paid.";
    case "REVIEWS_AS_SALES":
    case "TRENDS_AS_SALES":
    case "INDICATOR_EXAGGERATED":
    case "UNSUPPORTED_SALES_VOLUME":
      return "Back any sales figure with sold data (eBay Product Research totals or your own orders) — reviews, search interest and page text are not sales.";
    case "SOCIAL_INTEREST_AS_SALES":
    case "NEWS_AS_DEMAND":
      return "Use YouTube and news only as context — demand needs sold data (eBay Product Research totals or your own orders).";
    case "REGISTRATION_AS_TRUST":
      return "Treat the Companies House record as context only — check samples, reviews and terms before trusting a supplier.";
    case "COMPETITOR_REVENUE_UNAVAILABLE":
      return "Drop competitor revenue/sales claims — Arbitra can't see them; compare on listing-level evidence instead.";
    case "UNGROUNDED_CLAIM":
      return "Re-run with the missing evidence captured or imported; ungrounded statements were not used.";
    default:
      return "Refresh or add the evidence flagged above before acting.";
  }
}
