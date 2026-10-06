import { analystConfidence } from "./confidence";
import { buildCase, emptyDraft, keyFacts, st, type Draft } from "./case";
import { compareProductsAnswer, productAnswer } from "./compose-product";
import { portfolioAnswer } from "./compose-portfolio";
import { compareSellersAnswer, ownBusinessAnswer, sellerAnswer, sellerVsMeAnswer } from "./compose-seller";
import { listingAnswer } from "./compose-listing";
import type { AnalystData } from "./data";
import { answerFactRequests } from "./guards";
import type { AnalystPlan } from "./planner";
import { EvidencePool, day, isInferredOnly, money, num } from "./provenance";
import type { AnalystAnswer, AnswerItem, Statement } from "./types";
import { ANALYST_MODE_LABELS, ANALYST_MODES, INTENT_LABELS } from "./types";

/**
 * Deterministic answer composer (pure). Turns a plan + the data the tools gathered into one
 * grounded answer: VERDICT / WHY / EVIDENCE / CONFIDENCE / RISKS / OPPORTUNITY / MISSING DATA /
 * NEXT BEST ACTION when a decision is involved, a short headline + list/table otherwise.
 * Every statement cites evidence ids that exist in `answer.evidence`; statements resting only
 * on derived evidence are marked `inferred`; unknown facts go to `unavailable`.
 */

const PORTFOLIO = new Set(["TOP_OPPORTUNITIES", "AVOID_LIST", "MOMENTUM_UP", "MOMENTUM_DOWN", "SEASONAL", "DEMAND_VS_COMPETITION", "MARGIN_VS_RISK", "SUPPLIER_CHANGES", "REVIEW_PAIN_POINTS", "NEEDS_RESEARCH", "INVESTIGATE_TODAY", "THREATS"]);
const PRODUCT = new Set(["PRODUCT_VERDICT", "EXPLAIN_VERDICT", "IMPROVE_SCORE", "MISSING_EVIDENCE", "WHAT_CHANGED", "PROFIT_ANALYSIS", "RISK_ANALYSIS"]);
const LISTING = new Set(["LISTING_PSYCHOLOGY", "TITLE_STRUCTURE", "DESCRIPTION_WEAKNESSES", "IMAGE_CONCEPTS"]);

export const EXAMPLE_QUESTIONS = [
  "What should I sell this month?",
  "Find my strongest current opportunities.",
  "Which products should I avoid?",
  "What products are gaining momentum?",
  "What should I prepare for Christmas?",
  "Which products have strong demand but weak competition?",
  "Which products have good margins but unacceptable risk?",
  "What supplier price changes matter?",
  "What reviews reveal recurring customer pain points?",
  "Which products deserve more research?",
  "What should I investigate today?",
  "What are the biggest threats in my current product set?",
  "How is my store doing?",
];

function helpAnswer(draft: Draft) {
  draft.headline = "I answer from your own Arbitra data — products, captures, imports, sellers and your store.";
  draft.why = [
    st("Ask about one product (“Should I sell the PETLIBRO fountain?”, “Why is it marked AVOID?”, “What would make it SELL?”), compare products or sellers, or ask portfolio questions (opportunities, avoid list, momentum, seasonal, threats, what to investigate today)."),
    st(`Modes: ${ANALYST_MODES.map((m) => ANALYST_MODE_LABELS[m]).join(", ")}.`),
    st("Every answer shows its evidence with provenance — DIRECTLY OBSERVED, USER SUPPLIED, IMPORTED, OWN STORE VERIFIED DATA, INFERRED or UNAVAILABLE — and never fills in data Arbitra doesn't have."),
  ];
  draft.followUps = EXAMPLE_QUESTIONS.slice(0, 6);
}

function needsAnswer(plan: AnalystPlan, data: AnalystData, draft: Draft) {
  const wantSellers = plan.needs.seller || plan.needs.sellers2;
  draft.format = "simple";
  if (wantSellers) {
    draft.headline = plan.needs.sellers2 ? "Which sellers should I compare? Name two or more from your research." : "Which seller do you mean? Name one from your research.";
    draft.items = data.catalogSellers.slice(0, 8).map((s): AnswerItem => ({ productId: null, sellerKey: s.sellerKey, title: s.username, href: `/sellers/${s.sellerKey}`, verdict: null, badges: s.isDemo ? ["DEMO DATA"] : [], metrics: [{ label: "Your products they compete on", display: String(s.productsOverlapping), evidenceId: null }], reason: st("Seller in your research") }));
    if (!data.catalogSellers.length) draft.unavailable.push(st("No sellers in your research yet — analyse products or research a seller first.", [], "warning"));
  } else {
    draft.headline = plan.needs.products2 ? "Which products should I compare? Name two or more of your analysed products." : "Which product do you mean? Name it, or open the analyst from its product page.";
    draft.items = data.catalogProducts.slice(0, 8).map((p): AnswerItem => ({ productId: p.productId, sellerKey: null, title: p.title, href: `/products/${p.productId}`, verdict: null, badges: p.isDemo ? ["DEMO DATA"] : [], metrics: [{ label: "Opportunity", display: p.opportunity === null ? "unscored" : `${p.opportunity}/100`, evidenceId: null, inferred: true }], reason: st(`Analysed ${day(p.analysedAt)}`) }));
    if (!data.catalogProducts.length) draft.unavailable.push(st("You haven't analysed any products yet.", [], "warning"));
  }
  draft.notes.push(...plan.ambiguities);
}

function unavailableFactAnswer(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft) {
  draft.format = "structured";
  const cases = plan.productIds.map((id) => data.dossiers.find((d) => d.productId === id)).filter((d): d is NonNullable<typeof d> => Boolean(d)).map((d) => buildCase(d, pool, data));
  for (const c of cases) {
    draft.why.push(...keyFacts(c).map((s) => ({ ...s, text: cases.length > 1 ? `${c.d.title} — ${s.text}` : s.text })));
    draft.products.push({ productId: c.d.productId, title: c.d.title });
    if (c.d.isDemo) draft.isDemo = true;
  }
  draft.headline = "That isn't something Arbitra can know — here is what it does know";
  draft.followUps = ["What evidence am I missing before making this decision?", "How is my store doing?"];
}

export function composeAnswer(plan: AnalystPlan, data: AnalystData): AnalystAnswer {
  const pool = new EvidencePool(data.now);
  const draft = emptyDraft();

  if (plan.intent === "HELP") helpAnswer(draft);
  else if (plan.needs.product || plan.needs.products2 || plan.needs.seller || plan.needs.sellers2) needsAnswer(plan, data, draft);
  else if (plan.intent === "COMPARE_PRODUCTS") compareProductsAnswer(plan, data, pool, draft);
  else if (PRODUCT.has(plan.intent)) productAnswer(plan, data, pool, draft);
  else if (LISTING.has(plan.intent)) listingAnswer(plan, data, pool, draft);
  else if (PORTFOLIO.has(plan.intent)) portfolioAnswer(plan, data, pool, draft);
  else if (plan.intent === "SELLER_ANALYSIS") sellerAnswer(plan, data, pool, draft);
  else if (plan.intent === "COMPARE_SELLERS") compareSellersAnswer(plan, data, pool, draft);
  else if (plan.intent === "SELLER_VS_ME") sellerVsMeAnswer(plan, data, pool, draft);
  else if (plan.intent === "OWN_BUSINESS") ownBusinessAnswer(plan, data, pool, draft);
  else if (plan.intent === "UNAVAILABLE_FACT") unavailableFactAnswer(plan, data, pool, draft);

  // ---- hallucination guard: requested facts are answered from evidence or declared unavailable ----
  if (plan.factRequests.length) {
    const cases = plan.productIds.map((id) => data.dossiers.find((d) => d.productId === id)).filter((d): d is NonNullable<typeof d> => Boolean(d)).map((d) => buildCase(d, pool, data));
    const ob = data.ownBusiness;
    const ownIds = {
      units: ob?.hasData ? pool.add({ id: "own:units", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Units sold", value: ob.totals.units, display: num(ob.totals.units), observedAt: ob.period?.end ?? null, href: "/data?tab=sellerhub" }) : null,
      revenue: ob?.hasData ? pool.add({ id: "own:revenue", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Revenue", value: ob.totals.revenue, display: money(ob.totals.revenue, ob.currency), observedAt: ob.period?.end ?? null }) : null,
      period: ob?.hasData && ob.period ? pool.add({ id: "own:period", kind: "own_store", provenance: "OWN_STORE_VERIFIED", source: "Your Seller Hub reports (OWN STORE VERIFIED DATA)", field: "Data period", value: `${day(ob.period.start)} → ${day(ob.period.end)}`, observedAt: ob.period.end }) : null,
    };
    const facts = answerFactRequests(plan.factRequests, { cases: cases.map((c) => ({ d: c.d, ids: c.ids })), ownBusiness: ob, ownBusinessIds: ownIds, pool });
    draft.why = [...facts.statements, ...draft.why];
    draft.unavailable = [...facts.unavailable, ...draft.unavailable];
    if (plan.intent === "UNAVAILABLE_FACT" && facts.statements.length && !facts.unavailable.length) draft.headline = "Here's what your stored evidence says";
  }

  // ---- conversation references that couldn't be resolved ----
  for (const r of plan.references.filter((x) => !x.resolved)) draft.unavailable.push(st(`Couldn't resolve “${r.phrase}”: ${r.note}.`, [], "warning"));
  for (const a of plan.ambiguities) if (!draft.notes.includes(a)) draft.notes.push(a);

  return finalize(plan, data, pool, draft);
}

function finalize(plan: AnalystPlan, data: AnalystData, pool: EvidencePool, draft: Draft): AnalystAnswer {
  const cited = new Set<string>();
  const clean = (s: Statement): Statement => {
    const ids = [...new Set(s.evidenceIds.filter((id) => pool.has(id)))];
    ids.forEach((id) => cited.add(id));
    return { ...s, evidenceIds: ids, inferred: isInferredOnly(ids, pool) || undefined };
  };
  const cleanAll = (xs: Statement[]) => xs.map(clean).filter((s, i, arr) => arr.findIndex((y) => y.text === s.text) === i);
  const verdict = draft.verdict ? { ...draft.verdict, reasons: cleanAll(draft.verdict.reasons), blockers: cleanAll(draft.verdict.blockers) } : null;
  const why = cleanAll(draft.why);
  const risks = cleanAll(draft.risks);
  const opportunity = cleanAll(draft.opportunity);
  const missing = cleanAll(draft.missing);
  const next = cleanAll(draft.next);
  const unavailable = cleanAll(draft.unavailable);
  const items = draft.items.map((it) => ({ ...it, reason: clean(it.reason), metrics: it.metrics.map((m) => ({ ...m, evidenceId: m.evidenceId && pool.has(m.evidenceId) ? (cited.add(m.evidenceId), m.evidenceId) : null })) }));
  const tables = draft.tables.map((t) => ({ ...t, rows: t.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, evidenceId: c.evidenceId && pool.has(c.evidenceId) ? (cited.add(c.evidenceId), c.evidenceId) : null })) })) }));
  const cross = draft.cross.map((f) => ({ ...f, evidenceIds: f.evidenceIds.filter((id) => pool.has(id) && (cited.add(id), true)) }));
  const contradictions = draft.contradictions.map((c) => ({ ...c, a: clean(c.a), b: clean(c.b) }));
  const reasoning = draft.reasoning.map((r) => ({ ...r, evidenceIds: r.evidenceIds.filter((id) => pool.has(id) && (cited.add(id), true)) }));

  // Product answers carry ALL of the product's evidence (so the confidence can be inspected);
  // portfolio / list answers carry only what they cite.
  const focus = new Set(draft.format === "structured" ? draft.products.map((p) => p.productId) : []);
  const evidence = pool.all().filter((e) => cited.has(e.id) || (e.productId !== null && focus.has(e.productId)));
  const confidence = draft.confidence ?? analystConfidence({ evidence: pool.cited(cited), contradictions: contradictions.length, missingCritical: draft.missingCritical, now: data.now, isDemo: draft.isDemo });

  return {
    version: 1,
    question: plan.question,
    intent: plan.intent,
    requestedMode: plan.requestedMode,
    mode: plan.mode,
    generatedAt: data.now.toISOString(),
    headline: draft.headline || INTENT_LABELS[plan.intent],
    format: draft.format,
    verdict,
    why,
    risks,
    opportunity,
    missing,
    next,
    items,
    tables,
    cross,
    contradictions,
    assumptions: [...new Set(draft.assumptions)],
    unavailable,
    confidence,
    evidence,
    reasoning,
    toolsUsed: data.toolRuns,
    products: draft.products,
    sellers: draft.sellers,
    followUps: draft.followUps.slice(0, 4),
    provider: { id: "deterministic", narrative: null },
    demo: draft.isDemo ? "all" : evidence.some((e) => e.provenance === "DEMO") ? "some" : "none",
    notes: [...new Set(draft.notes)],
  };
}
