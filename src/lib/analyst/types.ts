import type { ConfidenceLevel } from "@/lib/intelligence/core";

/**
 * Arbitra AI Analyst — shared types (pure, safe in client components).
 *
 * The analyst answers questions by reasoning over data Arbitra already owns. Every
 * substantive statement carries the ids of the evidence it rests on, every piece of evidence
 * carries its provenance, and anything Arbitra does not know is stated as UNAVAILABLE —
 * never filled in. No hidden chain-of-thought is produced or stored: only a structured,
 * user-visible reasoning summary (factors + evidence ids).
 */

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

export const ANALYST_MODES = [
  "AUTO",
  "PRODUCT",
  "SELLER",
  "MARKET",
  "SEASONAL",
  "PROFIT",
  "RISK",
  "LISTING_PSYCHOLOGY",
  "REVIEW",
  "COMPETITOR",
  "OWN_BUSINESS",
] as const;
export type AnalystMode = (typeof ANALYST_MODES)[number];

export const ANALYST_MODE_LABELS: Record<AnalystMode, string> = {
  AUTO: "AUTO",
  PRODUCT: "PRODUCT ANALYST",
  SELLER: "SELLER ANALYST",
  MARKET: "MARKET ANALYST",
  SEASONAL: "SEASONAL ANALYST",
  PROFIT: "PROFIT ANALYST",
  RISK: "RISK ANALYST",
  LISTING_PSYCHOLOGY: "LISTING PSYCHOLOGY ANALYST",
  REVIEW: "REVIEW ANALYST",
  COMPETITOR: "COMPETITOR ANALYST",
  OWN_BUSINESS: "OWN BUSINESS ANALYST",
};

export const ANALYST_MODE_HELP: Record<AnalystMode, string> = {
  AUTO: "Arbitra picks the relevant tools for your question.",
  PRODUCT: "Verdicts, scores and evidence for your researched products.",
  SELLER: "Seller dossiers from your own research — strength, pricing, activity.",
  MARKET: "Market Pulse: opportunities, momentum, competition and threats across your products.",
  SEASONAL: "UK seasonal windows and which of your products fit them (timing, not demand).",
  PROFIT: "Net, risk-adjusted profit and margins from your stored costs and prices.",
  RISK: "Classification concerns, product checks, supplier and review risks.",
  LISTING_PSYCHOLOGY: "Titles, descriptions, trust and ethical conversion psychology.",
  REVIEW: "Review strength and recurring customer pain points you captured.",
  COMPETITOR: "Competing sellers on your products and how you compare.",
  OWN_BUSINESS: "Your own store's verified Seller Hub data (historical).",
};

// ---------------------------------------------------------------------------
// Intents (what the question asks)
// ---------------------------------------------------------------------------

export const ANALYST_INTENTS = [
  "TOP_OPPORTUNITIES",
  "AVOID_LIST",
  "PRODUCT_VERDICT",
  "EXPLAIN_VERDICT",
  "COMPARE_PRODUCTS",
  "SELLER_ANALYSIS",
  "COMPARE_SELLERS",
  "SELLER_VS_ME",
  "MOMENTUM_UP",
  "MOMENTUM_DOWN",
  "SEASONAL",
  "DEMAND_VS_COMPETITION",
  "MARGIN_VS_RISK",
  "SUPPLIER_CHANGES",
  "REVIEW_PAIN_POINTS",
  "LISTING_PSYCHOLOGY",
  "TITLE_STRUCTURE",
  "DESCRIPTION_WEAKNESSES",
  "IMAGE_CONCEPTS",
  "NEEDS_RESEARCH",
  "MISSING_EVIDENCE",
  "WHAT_CHANGED",
  "INVESTIGATE_TODAY",
  "THREATS",
  "OWN_BUSINESS",
  "IMPROVE_SCORE",
  "PROFIT_ANALYSIS",
  "RISK_ANALYSIS",
  "UNAVAILABLE_FACT",
  "HELP",
] as const;
export type AnalystIntent = (typeof ANALYST_INTENTS)[number];

export const INTENT_LABELS: Record<AnalystIntent, string> = {
  TOP_OPPORTUNITIES: "Strongest opportunities",
  AVOID_LIST: "Products to avoid",
  PRODUCT_VERDICT: "Product verdict",
  EXPLAIN_VERDICT: "Why this verdict",
  COMPARE_PRODUCTS: "Product comparison",
  SELLER_ANALYSIS: "Seller analysis",
  COMPARE_SELLERS: "Seller comparison",
  SELLER_VS_ME: "Seller vs your store",
  MOMENTUM_UP: "Gaining momentum",
  MOMENTUM_DOWN: "Losing momentum",
  SEASONAL: "Seasonal opportunities",
  DEMAND_VS_COMPETITION: "Demand × competition",
  MARGIN_VS_RISK: "Margin × risk",
  SUPPLIER_CHANGES: "Supplier price changes",
  REVIEW_PAIN_POINTS: "Review pain points",
  LISTING_PSYCHOLOGY: "Listing psychology",
  TITLE_STRUCTURE: "Title structure",
  DESCRIPTION_WEAKNESSES: "Description weaknesses",
  IMAGE_CONCEPTS: "Image concepts",
  NEEDS_RESEARCH: "Needs more research",
  MISSING_EVIDENCE: "Missing evidence",
  WHAT_CHANGED: "What changed",
  INVESTIGATE_TODAY: "Investigate today",
  THREATS: "Threats",
  OWN_BUSINESS: "Your store",
  IMPROVE_SCORE: "What would change the verdict",
  PROFIT_ANALYSIS: "Profit analysis",
  RISK_ANALYSIS: "Risk analysis",
  UNAVAILABLE_FACT: "Data availability",
  HELP: "What I can answer",
};

// ---------------------------------------------------------------------------
// Provenance + evidence
// ---------------------------------------------------------------------------

export type ProvenanceClass =
  | "OWN_STORE_VERIFIED"
  | "MARKETPLACE_API"
  | "IMPORTED"
  | "DIRECTLY_OBSERVED"
  | "USER_SUPPLIED"
  | "INFERRED"
  | "EXTERNAL_API"
  | "THIRD_PARTY"
  | "DEMO"
  | "UNAVAILABLE";

export const PROVENANCE_LABELS: Record<ProvenanceClass, string> = {
  OWN_STORE_VERIFIED: "OWN STORE VERIFIED DATA",
  MARKETPLACE_API: "MARKETPLACE API",
  IMPORTED: "IMPORTED",
  DIRECTLY_OBSERVED: "DIRECTLY OBSERVED",
  USER_SUPPLIED: "USER SUPPLIED",
  INFERRED: "INFERRED",
  EXTERNAL_API: "EXTERNAL SOURCE",
  THIRD_PARTY: "THIRD-PARTY DATA",
  DEMO: "DEMO DATA",
  UNAVAILABLE: "UNAVAILABLE / UNKNOWN",
};

export const PROVENANCE_HELP: Record<ProvenanceClass, string> = {
  OWN_STORE_VERIFIED: "From your own Seller Hub reports — verified for your store, historical (not live).",
  MARKETPLACE_API: "From an official marketplace API.",
  IMPORTED: "From a file or form you imported (eBay Product Research, supplier sheets, Google Trends) — as of its report date.",
  DIRECTLY_OBSERVED: "Seen on a page you were viewing and captured by you — what the page showed then, not official API data.",
  USER_SUPPLIED: "Entered by you.",
  INFERRED: "Derived by Arbitra from other data (a score, a calculation, a theme) — not directly observed.",
  EXTERNAL_API: "From an external public source (YouTube, Companies House, GDELT news, reference FX rates) — context only: never sales, demand or a reliability guarantee.",
  THIRD_PARTY: "From a third-party or community dataset (e.g. Open Food Facts, third-party review data) — not official marketplace data; may be incomplete.",
  DEMO: "Generated sample data — never real.",
  UNAVAILABLE: "Arbitra has no data for this.",
};

export type Freshness = "FRESH" | "RECENT" | "AGING" | "STALE" | "UNKNOWN" | "TIMELESS";

export const FRESHNESS_LABELS: Record<Freshness, string> = {
  FRESH: "fresh (< 2 days)",
  RECENT: "recent (< 1 week)",
  AGING: "aging (1–4 weeks)",
  STALE: "stale (> 4 weeks)",
  UNKNOWN: "age unknown",
  TIMELESS: "calendar / rule",
};

export type EvidenceKind =
  | "analysis"
  | "score"
  | "classification"
  | "concern"
  | "observation"
  | "signal"
  | "research"
  | "supplier"
  | "trend"
  | "own_sales"
  | "own_listing"
  | "own_store"
  | "capture"
  | "reviews"
  | "listings"
  | "indicator"
  | "calendar"
  | "seller"
  | "seller_comparison"
  | "watchlist"
  | "profit"
  | "product_risk"
  | "listing_quality"
  | "derived"
  | "external_social"
  | "external_news"
  | "external_company"
  | "external_fx"
  | "external_product"
  | "external_reviews";

export interface EvidenceRef {
  /** Stable id within an answer (statements cite these). */
  id: string;
  kind: EvidenceKind;
  provenance: ProvenanceClass;
  /** Human label of where it came from, e.g. "eBay Product Research (user supplied)". */
  source: string;
  /** Product title / seller name the value describes. */
  subject: string | null;
  productId: string | null;
  sellerKey: string | null;
  /** The field the value is for, e.g. "Average sold price". */
  field: string;
  /** The raw value (null = unavailable — never 0). */
  value: string | number | boolean | null;
  /** Ready-to-show value. */
  display: string;
  observedAt: string | null;
  freshness: Freshness;
  /** 0–1 record confidence where the source provides one. */
  confidence: number | null;
  /** Underlying stored record id (capture, import record, observation…). */
  recordId: string | null;
  /** Link inside Arbitra where the user can inspect it. */
  href: string | null;
  note: string | null;
}

/** One sentence of an answer and the evidence behind it. */
export interface Statement {
  text: string;
  evidenceIds: string[];
  /** True when the statement rests on inferred (derived) evidence — the UI marks it. */
  inferred?: boolean;
  tone?: "positive" | "negative" | "neutral" | "warning";
}

// ---------------------------------------------------------------------------
// Verdicts, confidence, cross-analysis
// ---------------------------------------------------------------------------

export const ANALYST_VERDICTS = ["STRONG_SELL", "SELL", "WATCH", "RESEARCH_MORE", "AVOID", "STRONG_AVOID"] as const;
export type AnalystVerdict = (typeof ANALYST_VERDICTS)[number];

export const VERDICT_LABELS: Record<AnalystVerdict, string> = {
  // Arbitra shows ONE decision vocabulary everywhere — SELL / WATCH / AVOID / RESEARCH REQUIRED.
  // The strong variants keep their nuance as a qualifier, never as a fifth decision.
  STRONG_SELL: "SELL · STRONG EVIDENCE",
  SELL: "SELL",
  WATCH: "WATCH",
  RESEARCH_MORE: "RESEARCH REQUIRED",
  AVOID: "AVOID",
  STRONG_AVOID: "AVOID · SERIOUS CONCERNS",
};

export const VERDICT_TONE: Record<AnalystVerdict, "good" | "info" | "warn" | "bad" | "muted"> = {
  STRONG_SELL: "good",
  SELL: "good",
  WATCH: "info",
  RESEARCH_MORE: "muted",
  AVOID: "bad",
  STRONG_AVOID: "bad",
};

export interface VerdictResult {
  code: AnalystVerdict;
  label: string;
  /** Why this verdict (each cites evidence). */
  reasons: Statement[];
  /** What stops it being one step better. */
  blockers: Statement[];
  /** What evidence would move it up (e.g. to SELL). */
  upgradeIf: string[];
  /** What evidence would change Arbitra's mind (move it down). */
  downgradeIf: string[];
  /** The classification it started from (never the only input). */
  basedOn: { classification: string | null; opportunity: number | null; confidenceScore: number; contradictions: number };
}

export interface ConfidenceFactor {
  key: string;
  label: string;
  /** Points added (+) or removed (−). */
  effect: number;
  detail: string;
}

export interface AnalystConfidence {
  score: number;
  level: ConfidenceLevel;
  factors: ConfidenceFactor[];
  summary: string;
}

export type CrossStance = "supports" | "warns" | "contradiction" | "neutral" | "unknown";

export interface CrossFinding {
  key: string;
  /** The two modules combined, e.g. ["Demand", "Competition"]. */
  dimensions: [string, string];
  stance: CrossStance;
  title: string;
  text: string;
  evidenceIds: string[];
  /** Missing inputs when stance = unknown. */
  missing: string[];
  productId: string | null;
}

export interface Contradiction {
  key: string;
  a: Statement;
  b: Statement;
  /** How the analyst treats it (never silently picks a side). */
  resolution: string;
  productId: string | null;
}

export interface ReasoningFactor {
  factor: string;
  effect: "raises" | "lowers" | "neutral" | "blocks";
  detail: string;
  evidenceIds: string[];
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

export interface AnswerMetric {
  label: string;
  display: string;
  evidenceId: string | null;
  inferred?: boolean;
}

export interface AnswerItem {
  productId: string | null;
  sellerKey: string | null;
  title: string;
  href: string | null;
  verdict: AnalystVerdict | null;
  badges: string[];
  metrics: AnswerMetric[];
  reason: Statement;
}

export interface AnswerTable {
  title: string;
  columns: string[];
  rows: Array<{ label: string; cells: Array<{ display: string; evidenceId: string | null; inferred?: boolean; leader?: boolean }> }>;
  note: string | null;
}

export type AnswerSectionKey = "verdict" | "why" | "risks" | "opportunity" | "missing" | "next";

export interface AnalystAnswer {
  knowledge?: import("@/lib/obsidian/types").UserKnowledge;
  version: 1;
  question: string;
  intent: AnalystIntent;
  requestedMode: AnalystMode;
  mode: AnalystMode;
  generatedAt: string;
  headline: string;
  /** structured = VERDICT / WHY / EVIDENCE / … ; simple = headline + list/table. */
  format: "structured" | "simple";
  verdict: (VerdictResult & { productId: string | null; subject: string | null }) | null;
  why: Statement[];
  risks: Statement[];
  opportunity: Statement[];
  missing: Statement[];
  next: Statement[];
  items: AnswerItem[];
  tables: AnswerTable[];
  cross: CrossFinding[];
  contradictions: Contradiction[];
  assumptions: string[];
  /** Explicit "this is not available" statements (hallucination guard output). */
  unavailable: Statement[];
  confidence: AnalystConfidence;
  evidence: EvidenceRef[];
  reasoning: ReasoningFactor[];
  toolsUsed: Array<{ tool: string; ok: boolean; note: string | null }>;
  products: Array<{ productId: string; title: string }>;
  sellers: Array<{ sellerKey: string; username: string }>;
  followUps: string[];
  /** How the text was produced. deterministic = Arbitra's structured engine (no LLM). */
  provider: { id: string; narrative: string | null };
  /** Whether the answer rests on demo data: all of it, some of it, or none. */
  demo: "all" | "some" | "none";
  notes: string[];
}

export const SECTION_LABELS: Record<AnswerSectionKey | "evidence" | "confidence", string> = {
  verdict: "VERDICT",
  why: "WHY",
  evidence: "EVIDENCE",
  confidence: "CONFIDENCE",
  risks: "RISKS",
  opportunity: "OPPORTUNITY",
  missing: "MISSING DATA",
  next: "NEXT BEST ACTION",
};

/** Prefixes the verdict's first reason starts with — stripped where only the substance is shown. */
const REASON_PREFIX = /^(Classified [A-Z_ ]+:|The scores support selling:|The scores need a closer look:|Serious risk found:)\s*/;
export function reasonSubstance(text: string): string {
  return text.replace(REASON_PREFIX, "").trim();
}
