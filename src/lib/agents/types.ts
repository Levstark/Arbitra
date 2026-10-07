import type { AnalystPlan, AnalystToolId } from "@/lib/analyst/planner";
import type { AnalystConfidence, AnalystVerdict, Contradiction, EvidenceRef, ProvenanceClass, Statement } from "@/lib/analyst/types";

/**
 * Arbitra multi-agent intelligence — shared types (pure, client-safe).
 *
 * Specialist agents analyse the user's own Arbitra evidence (via the Phase 6 analyst tools and
 * case files), ARBITRA CORE coordinates them, and the EVIDENCE AUDITOR checks their claims.
 * Every result is structured; no hidden chain-of-thought is produced or stored.
 */

export const AGENT_ROLES = [
  "ARBITRA_CORE",
  "PRODUCT_HUNTER",
  "MARKET_ANALYST",
  "SELLER_ANALYST",
  "PROFIT_ANALYST",
  "RISK_ANALYST",
  "SEASONAL_ANALYST",
  "PSYCHOLOGY_ANALYST",
  "REVIEW_ANALYST",
  "LISTING_ANALYST",
  "CREATIVE_ANALYST",
  "OWN_BUSINESS_ANALYST",
  "EVIDENCE_AUDITOR",
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
export type SpecialistRole = Exclude<AgentRole, "ARBITRA_CORE" | "EVIDENCE_AUDITOR">;

export const AGENT_LABELS: Record<AgentRole, string> = {
  ARBITRA_CORE: "ARBITRA CORE",
  PRODUCT_HUNTER: "PRODUCT HUNTER",
  MARKET_ANALYST: "MARKET ANALYST",
  SELLER_ANALYST: "SELLER ANALYST",
  PROFIT_ANALYST: "PROFIT ANALYST",
  RISK_ANALYST: "RISK ANALYST",
  SEASONAL_ANALYST: "SEASONAL ANALYST",
  PSYCHOLOGY_ANALYST: "PSYCHOLOGY ANALYST",
  REVIEW_ANALYST: "REVIEW ANALYST",
  LISTING_ANALYST: "LISTING ANALYST",
  CREATIVE_ANALYST: "CREATIVE ANALYST",
  OWN_BUSINESS_ANALYST: "OWN BUSINESS ANALYST",
  EVIDENCE_AUDITOR: "EVIDENCE AUDITOR",
};

export const AGENT_DESCRIPTIONS: Record<AgentRole, string> = {
  ARBITRA_CORE: "Understands the objective, picks only the agents it needs, combines their findings, resolves disagreements by evidence quality and gives one grounded verdict.",
  PRODUCT_HUNTER: "Judges the opportunity: opportunity score, Sell/Avoid classification and the sold-data evidence behind demand.",
  MARKET_ANALYST: "Demand against competition, market momentum, search interest (never sales) and asking-price levels.",
  SELLER_ANALYST: "Competing sellers in your research: strength, threat, pricing, postage and activity.",
  PROFIT_ANALYST: "Margin, net and risk-adjusted profit, and whether the selling price is a sold price or only an asking price.",
  RISK_ANALYST: "Classification concerns, product checks (safety, IP/VeRO, returns, shipping), supplier stock and delivery, review problems.",
  SEASONAL_ANALYST: "UK seasonal windows and timing — when to act, never how much will sell.",
  PSYCHOLOGY_ANALYST: "Ethical conversion psychology and UK trust signals for the listing.",
  REVIEW_ANALYST: "Ratings and recurring complaints from reviews you captured (a review count is never a sales figure).",
  LISTING_ANALYST: "Title structure, item specifics, description completeness and readability.",
  CREATIVE_ANALYST: "Image concepts built only from the product's own facts.",
  OWN_BUSINESS_ANALYST: "Your own store's verified Seller Hub results (historical, not live).",
  EVIDENCE_AUDITOR: "Independently checks every agent's claims against the evidence before a strong verdict — it can lower confidence or block.",
};

/** How an agent's verdict leans, normalised so ARBITRA CORE can compare agents. */
export type AgentStance = "positive" | "caution" | "hold" | "negative" | "insufficient" | "info";

export type ClaimKind =
  | "demand"
  | "sales_volume"
  | "sold_price"
  | "asking_price"
  | "search_interest"
  | "reviews"
  | "indicator"
  | "margin"
  | "risk"
  | "timing"
  | "competition"
  | "store_performance"
  | "competitor_private"
  | "social_interest"
  | "news_event"
  | "company_registration"
  | "fx_rate"
  | "other";

/** A checkable statement an agent makes — the Evidence Auditor verifies these. */
export interface AgentClaim {
  id: string;
  kind: ClaimKind;
  text: string;
  /** The exact value claimed (number or text), when there is one. */
  value: number | string | null;
  evidenceIds: string[];
  subjectId: string | null;
}

export interface AgentSubject {
  kind: "product" | "seller" | "store" | "portfolio";
  id: string;
  title: string;
  verdict: string | null;
  stance: AgentStance;
  confidence: number;
  note: string;
  /** Evidence this agent's judgement of the subject rests on. */
  evidenceIds: string[];
  /** A hard stop for this subject (e.g. a serious compliance check). */
  blocking?: boolean;
  /** Share (0–1) of this subject's cited evidence that is INFERRED. */
  inferredShare?: number;
}

export type AgentStatus = "completed" | "failed";

/** A structured task ARBITRA CORE delegates to one specialist (no free-form prompt). */
export interface AgentTask {
  objective: string;
  intent: AnalystPlan["intent"];
  /** assess = judge the given subjects; shortlist = scan the portfolio and pick candidates for the others. */
  mode: "assess" | "shortlist";
  productIds: string[];
  sellerKeys: string[];
  /** 1 = lead / independent agents, 2 = agents that vet the lead's shortlist, 3 = Evidence Auditor. */
  wave: 1 | 2 | 3;
  /** Plain-language description shown to the user. */
  summary: string;
}

export interface AgentResult {
  role: AgentRole;
  label: string;
  task: string;
  status: AgentStatus;
  verdict: string | null;
  stance: AgentStance;
  headline: string;
  subjects: AgentSubject[];
  findings: Statement[];
  claims: AgentClaim[];
  risks: Statement[];
  missing: Statement[];
  assumptions: string[];
  contradictions: Contradiction[];
  nextAction: Statement | null;
  evidenceIds: string[];
  provenance: Partial<Record<ProvenanceClass, number>>;
  confidence: AnalystConfidence;
  toolsUsed: AnalystToolId[];
  capabilitiesUsed: string[];
  /** Products a lead agent shortlisted for the next wave (empty otherwise). */
  shortlist: string[];
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  error: string | null;
}

// ---------------------------------------------------------------------------
// Evidence Auditor
// ---------------------------------------------------------------------------

export type AuditIssueCode =
  | "ASKING_PRICE_AS_SOLD"
  | "REVIEWS_AS_SALES"
  | "TRENDS_AS_SALES"
  | "INDICATOR_EXAGGERATED"
  | "COMPETITOR_REVENUE_UNAVAILABLE"
  | "UNSUPPORTED_SALES_VOLUME"
  | "UNGROUNDED_CLAIM"
  | "STALE_EVIDENCE"
  | "LOW_CONFIDENCE_INFERENCE"
  | "CONTRADICTORY_OBSERVATIONS"
  | "DEMAND_EVIDENCE_INCOMPLETE"
  | "DEMO_DATA"
  | "PERMISSION_VIOLATION"
  | "AGENT_FAILED"
  | "SOCIAL_INTEREST_AS_SALES"
  | "NEWS_AS_DEMAND"
  | "REGISTRATION_AS_TRUST";

export type AuditSeverity = "block" | "caution";

export interface AuditIssue {
  code: AuditIssueCode;
  severity: AuditSeverity;
  agent: AgentRole | null;
  claimId: string | null;
  subjectId: string | null;
  text: string;
  evidenceIds: string[];
}

export type AuditStatus = "PASS" | "CAUTION" | "BLOCK";

export interface AuditReport {
  status: AuditStatus;
  issues: AuditIssue[];
  checkedClaims: number;
  checkedAgents: number;
  /** Points removed from the final confidence. */
  confidencePenalty: number;
}

// ---------------------------------------------------------------------------
// ARBITRA CORE
// ---------------------------------------------------------------------------

export interface DisagreementPosition {
  role: AgentRole;
  verdict: string | null;
  stance: AgentStance;
  confidence: number;
  /** Evidence-quality weight (confidence × share of non-inferred evidence). */
  weight: number;
}

export interface Disagreement {
  subjectId: string;
  subjectTitle: string;
  positions: DisagreementPosition[];
  outcome: "cautious_side_prevails" | "positive_side_prevails" | "negative_side_prevails" | "research_more";
  resolution: string;
}

export interface PolicyStep {
  rule: string;
  effect: "cap" | "block" | "lower_confidence" | "keep" | "note";
  detail: string;
  cap: AnalystVerdict | null;
}

export interface CoreVerdict {
  verdict: AnalystVerdict | null;
  label: string | null;
  subject: { kind: AgentSubject["kind"]; id: string; title: string } | null;
  headline: string;
  reasons: Statement[];
  policy: PolicyStep[];
  confidence: AnalystConfidence;
  disagreements: Disagreement[];
  ranking: Array<{ id: string; title: string; verdict: AnalystVerdict; confidence: number; baseline: AnalystVerdict }>;
  nextActions: Statement[];
  /** Facts that were asked for but Arbitra can't know (hallucination guard output). */
  unavailable: Statement[];
  /** The Phase 6 analyst verdict the core started from (never exceeded). */
  baseline: AnalystVerdict | null;
}

export interface SelectedAgent {
  role: AgentRole;
  task: string;
  reason: string;
  wave: 1 | 2 | 3;
  /** Required by the objective (runs even when evidence is thin) vs. added because evidence exists. */
  required: boolean;
}

export interface SkippedAgent {
  role: AgentRole;
  reason: string;
}

export interface MultiAgentRunResult {
  version: 1;
  objective: string;
  intent: AnalystPlan["intent"];
  plan: Pick<AnalystPlan, "intent" | "mode" | "productIds" | "sellerKeys" | "references" | "factRequests" | "ambiguities" | "needs">;
  selected: SelectedAgent[];
  skipped: SkippedAgent[];
  results: AgentResult[];
  audit: AuditReport | null;
  core: CoreVerdict;
  evidence: EvidenceRef[];
  status: "completed" | "partial" | "failed";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  provider: { id: string; narrative: string | null };
  notes: string[];
}

export const STANCE_LABELS: Record<AgentStance, string> = {
  positive: "positive",
  caution: "caution",
  hold: "hold",
  negative: "negative",
  insufficient: "insufficient evidence",
  info: "informational",
};

// ---------------------------------------------------------------------------
// Live execution events (streamed to the UI as they really happen)
// ---------------------------------------------------------------------------

export type AgentEvent =
  | { type: "plan"; at: number; intent: string; kind: string; tools: string[]; candidates: Array<{ role: AgentRole; wave: 1 | 2 | 3; required: boolean }>; skipped: SkippedAgent[] }
  | { type: "evidence"; at: number; tools: Array<{ tool: string; ok: boolean; note: string | null }> }
  | { type: "wave"; at: number; wave: 1 | 2 | 3; roles: AgentRole[]; skipped: SkippedAgent[] }
  | { type: "agent_start"; at: number; role: AgentRole; wave: 1 | 2 | 3 }
  | { type: "agent_end"; at: number; role: AgentRole; wave: 1 | 2 | 3; status: AgentStatus; verdict: string | null; stance: AgentStance; durationMs: number; error: string | null }
  | { type: "core"; at: number; verdict: string | null; label: string | null; headline: string }
  | { type: "done"; at: number; runId: string | null; result: MultiAgentRunResult }
  | { type: "error"; at: number; message: string };

export type AgentEventSink = (e: AgentEvent) => void;
