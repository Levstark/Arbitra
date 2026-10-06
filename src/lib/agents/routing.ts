import type { AnalystData } from "@/lib/analyst/data";
import type { AnalystPlan, AnalystToolId } from "@/lib/analyst/planner";
import type { AnalystIntent } from "@/lib/analyst/types";
import { INTENT_LABELS } from "@/lib/analyst/types";
import { AGENT_REGISTRY, CORE_POLICY, type AgentRegistry } from "./registry";
import { SHORTLIST_MAX } from "./specialists";
import { AGENT_ROLES, type AgentRole, type SkippedAgent, type SpecialistRole } from "./types";

/**
 * Agent routing (pure, deterministic). ARBITRA CORE reads the objective (via the Phase 6 query
 * planner) and selects ONLY the agents it needs:
 *  1. by objective — which angles the question involves (sourcing decision, comparison,
 *     portfolio, seller, listing, own store, single-domain profit / risk);
 *  2. by evidence — optional agents run only when there is evidence for them to look at
 *     (captured reviews, a seasonal fit, linked own-store data…), unless the objective asks for
 *     that angle explicitly, in which case they run and report honestly that evidence is thin.
 * Every agent that doesn't run is listed with the reason. Portfolio objectives run in waves:
 * a lead agent shortlists, the others vet the shortlist, the Evidence Auditor checks everyone.
 */

export type RouteKind = "product" | "compare" | "domain" | "portfolio" | "seller" | "listing" | "store" | "facts" | "clarify" | "help";
export type EvidenceCondition = "always" | "reviews" | "seasonal" | "own" | "listing" | "sellers";

export interface RouteCandidate {
  role: AgentRole;
  wave: 1 | 2 | 3;
  mode: "assess" | "shortlist";
  required: boolean;
  condition: EvidenceCondition;
  reason: string;
}

export interface RouteFlags {
  listing: boolean;
  images: boolean;
  full: boolean;
  seasonal: boolean;
  reviews: boolean;
  own: boolean;
  risk: boolean;
  profit: boolean;
}

export interface RoutePlan {
  kind: RouteKind;
  intent: AnalystIntent;
  lead: SpecialistRole | null;
  candidates: RouteCandidate[];
  skipped: SkippedAgent[];
  productIds: string[];
  sellerKeys: string[];
  /** Read-only tools to load: the union of the candidates' declared tools (+ ARBITRA CORE's). */
  tools: AnalystToolId[];
  flags: RouteFlags;
}

const PRODUCT_DECISION = new Set<AnalystIntent>(["PRODUCT_VERDICT", "EXPLAIN_VERDICT", "IMPROVE_SCORE", "MISSING_EVIDENCE", "WHAT_CHANGED"]);
const LISTING_INTENTS = new Set<AnalystIntent>(["LISTING_PSYCHOLOGY", "TITLE_STRUCTURE", "DESCRIPTION_WEAKNESSES", "IMAGE_CONCEPTS"]);

export const PORTFOLIO_ROUTES: Partial<Record<AnalystIntent, { lead: SpecialistRole; vet: SpecialistRole[]; optional?: Array<{ role: SpecialistRole; condition: EvidenceCondition }>; parallel?: SpecialistRole[] }>> = {
  TOP_OPPORTUNITIES: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST"], optional: [{ role: "SEASONAL_ANALYST", condition: "seasonal" }] },
  INVESTIGATE_TODAY: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST"], optional: [{ role: "SEASONAL_ANALYST", condition: "seasonal" }] },
  NEEDS_RESEARCH: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST", "PROFIT_ANALYST", "RISK_ANALYST"] },
  DEMAND_VS_COMPETITION: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST"] },
  MOMENTUM_UP: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST"] },
  MOMENTUM_DOWN: { lead: "PRODUCT_HUNTER", vet: ["MARKET_ANALYST"] },
  AVOID_LIST: { lead: "PRODUCT_HUNTER", vet: ["RISK_ANALYST", "PROFIT_ANALYST"] },
  SEASONAL: { lead: "SEASONAL_ANALYST", vet: ["PRODUCT_HUNTER", "PROFIT_ANALYST"] },
  MARGIN_VS_RISK: { lead: "PROFIT_ANALYST", vet: ["RISK_ANALYST"] },
  SUPPLIER_CHANGES: { lead: "PROFIT_ANALYST", vet: ["RISK_ANALYST"] },
  REVIEW_PAIN_POINTS: { lead: "REVIEW_ANALYST", vet: ["RISK_ANALYST"] },
  THREATS: { lead: "RISK_ANALYST", vet: ["MARKET_ANALYST"], parallel: ["SELLER_ANALYST"] },
};

export function routeFlags(objective: string, plan: AnalystPlan): RouteFlags {
  const q = objective.toLowerCase();
  return {
    listing: /\b(listing|title|description|copy|psycholog\w*|trust signals?|conversion rate|click-?through)\b/.test(q),
    images: /\b(photos?|images?|pictures?|shots?|creative)\b/.test(q),
    full: /\b(full (review|analysis|picture|breakdown)|every angle|all angles|everything|complete (review|analysis)|all (the )?agents)\b/.test(q),
    seasonal: /\b(season\w*|christmas|xmas|black friday|cyber monday|halloween|easter|valentine'?s?|mother'?s day|father'?s day|summer|winter|back to school|timing)\b/.test(q),
    reviews: /\b(reviews?|ratings?|complain\w*|buyers? (say|think))\b/.test(q),
    own: plan.aboutOwnStore || /\b(my (store|shop|sales|own listings?|seller hub)|i('ve)? sold)\b/.test(q),
    risk: /\b(risks?|risky|safe(ty)?|vero|compliance|supplier|stock|returns?)\b/.test(q),
    profit: /\b(profit\w*|margins?|roi|fees?|break-?even)\b/.test(q),
  };
}

const ROLE_FOCUS: Record<AgentRole, string> = {
  ARBITRA_CORE: "coordinate",
  PRODUCT_HUNTER: "opportunity, classification and the sold-data evidence behind demand",
  MARKET_ANALYST: "demand against competition, momentum and search interest",
  SELLER_ANALYST: "competing sellers in your research",
  PROFIT_ANALYST: "margin, net and risk-adjusted profit and the sold-vs-asking price basis",
  RISK_ANALYST: "product checks, classification risk and supplier stability",
  SEASONAL_ANALYST: "UK seasonal timing (never demand)",
  PSYCHOLOGY_ANALYST: "ethical conversion psychology and UK trust signals",
  REVIEW_ANALYST: "ratings and recurring complaints (never sales)",
  LISTING_ANALYST: "title, item specifics, description completeness and readability",
  CREATIVE_ANALYST: "image concepts from the product's own facts",
  OWN_BUSINESS_ANALYST: "your own verified Seller Hub results",
  EVIDENCE_AUDITOR: "checking every agent's claims against the evidence",
};

export function taskSummary(role: AgentRole, mode: "assess" | "shortlist", intent: AnalystIntent, productCount: number, sellerCount: number): string {
  if (role === "EVIDENCE_AUDITOR") return "Check every agent's claims, evidence ids, freshness and contradictions before ARBITRA CORE concludes.";
  if (mode === "shortlist") return `Scan your analysed products for “${INTENT_LABELS[intent]}” and shortlist up to ${SHORTLIST_MAX} for the other specialists — judging ${ROLE_FOCUS[role]}.`;
  if (role === "SELLER_ANALYST" && intent === "THREATS") return "Find sellers in your research that are measurably getting stronger.";
  if (role === "SELLER_ANALYST") return `Assess ${sellerCount} seller${sellerCount === 1 ? "" : "s"}: ${ROLE_FOCUS[role]}.`;
  if (role === "OWN_BUSINESS_ANALYST" && !productCount) return `Assess ${ROLE_FOCUS[role]}.`;
  return `Assess ${productCount} product${productCount === 1 ? "" : "s"}: ${ROLE_FOCUS[role]}.`;
}

function kindOf(plan: AnalystPlan): RouteKind {
  if (plan.intent === "HELP") return "help";
  if (plan.needs.product || plan.needs.products2 || plan.needs.seller || plan.needs.sellers2) return "clarify";
  if (plan.intent === "COMPARE_PRODUCTS") return "compare";
  if (PRODUCT_DECISION.has(plan.intent) || (plan.intent === "UNAVAILABLE_FACT" && plan.productIds.length)) return "product";
  if (plan.intent === "PROFIT_ANALYSIS" || plan.intent === "RISK_ANALYSIS") return "domain";
  if (PORTFOLIO_ROUTES[plan.intent]) return "portfolio";
  if (plan.intent === "SELLER_ANALYSIS" || plan.intent === "COMPARE_SELLERS" || plan.intent === "SELLER_VS_ME") return "seller";
  if (LISTING_INTENTS.has(plan.intent)) return "listing";
  if (plan.intent === "OWN_BUSINESS") return "store";
  return "facts";
}

export function planRoute(plan: AnalystPlan, objective: string, registry: AgentRegistry = AGENT_REGISTRY): RoutePlan {
  const kind = kindOf(plan);
  const flags = routeFlags(objective, plan);
  const c: RouteCandidate[] = [];
  const add = (role: AgentRole, o: Partial<RouteCandidate> & { reason: string }) => {
    if (!registry.has(role) || c.some((x) => x.role === role)) return;
    c.push({ role, wave: o.wave ?? 1, mode: o.mode ?? "assess", required: o.required ?? true, condition: o.condition ?? "always", reason: o.reason });
  };
  let lead: SpecialistRole | null = null;
  const productIds = kind === "compare" ? plan.productIds.slice(0, 6) : kind === "listing" ? plan.productIds.slice(0, 1) : plan.productIds.slice(0, 3);

  switch (kind) {
    case "product":
    case "compare": {
      const core = "Needed for every sourcing decision";
      add("PRODUCT_HUNTER", { reason: `${core}: is there an evidenced opportunity?` });
      add("MARKET_ANALYST", { reason: `${core}: demand against competition.` });
      add("PROFIT_ANALYST", { reason: `${core}: does it make money, and on sold or asking prices?` });
      add("RISK_ANALYST", { reason: `${core}: product, compliance and supplier risk.` });
      add("SEASONAL_ANALYST", flags.seasonal ? { reason: "Your objective mentions timing or a season." } : { required: false, condition: "seasonal", reason: "A seasonal window affects this product's timing." });
      add("REVIEW_ANALYST", flags.reviews ? { reason: "Your objective mentions reviews." } : { required: false, condition: "reviews", reason: "Reviews were captured for this product." });
      add("OWN_BUSINESS_ANALYST", flags.own ? { reason: "Your objective is about your own store." } : { required: false, condition: "own", reason: "Your own Seller Hub data is linked to this product." });
      if (plan.sellerKeys.length) add("SELLER_ANALYST", { reason: "Your objective names a competing seller." });
      if (kind === "product" && (flags.listing || flags.full)) {
        add("LISTING_ANALYST", { required: false, condition: "listing", reason: "Your objective asks about the listing." });
        add("PSYCHOLOGY_ANALYST", { required: false, condition: "listing", reason: "Your objective asks about the listing." });
      }
      if (kind === "product" && (flags.images || flags.full)) add("CREATIVE_ANALYST", { reason: "Your objective asks about images." });
      add("EVIDENCE_AUDITOR", { wave: 3, reason: "A verdict is being given — every claim is checked first." });
      break;
    }
    case "domain": {
      const role: SpecialistRole = plan.intent === "PROFIT_ANALYSIS" ? "PROFIT_ANALYST" : "RISK_ANALYST";
      add(role, { reason: `Your objective is a ${plan.intent === "PROFIT_ANALYSIS" ? "profit" : "risk"} question.` });
      if (role === "PROFIT_ANALYST" && flags.risk) add("RISK_ANALYST", { reason: "Your objective also asks about risk." });
      if (role === "RISK_ANALYST") add("REVIEW_ANALYST", flags.reviews ? { reason: "Your objective mentions reviews." } : { required: false, condition: "reviews", reason: "Captured reviews add return and complaint risk." });
      if (role === "RISK_ANALYST" && flags.profit) add("PROFIT_ANALYST", { reason: "Your objective also asks about profit." });
      add("EVIDENCE_AUDITOR", { wave: 3, reason: "Profit and risk figures are checked against their evidence." });
      break;
    }
    case "portfolio": {
      const r = PORTFOLIO_ROUTES[plan.intent]!;
      lead = r.lead;
      add(r.lead, { mode: "shortlist", reason: `Lead for “${INTENT_LABELS[plan.intent]}”: scans your products and shortlists candidates.` });
      for (const p of r.parallel ?? []) add(p, { reason: "Independent view of the same objective." });
      for (const v of r.vet) add(v, { wave: 2, reason: `Vets the shortlist: ${ROLE_FOCUS[v]}.` });
      for (const o of r.optional ?? []) add(o.role, flags.seasonal && o.role === "SEASONAL_ANALYST" ? { wave: 2, reason: "Your objective mentions timing or a season." } : { wave: 2, required: false, condition: o.condition, reason: `Shortlisted products have evidence for ${ROLE_FOCUS[o.role]}.` });
      add("EVIDENCE_AUDITOR", { wave: 3, reason: "Shortlist verdicts are checked before ARBITRA CORE ranks them." });
      break;
    }
    case "seller": {
      add("SELLER_ANALYST", { reason: "Your objective is about competing sellers." });
      if (plan.intent === "SELLER_VS_ME") add("OWN_BUSINESS_ANALYST", { reason: "Comparing a seller with your own store needs your Seller Hub data." });
      add("EVIDENCE_AUDITOR", { wave: 3, reason: "Competitor claims are checked (Arbitra never estimates their sales or revenue)." });
      break;
    }
    case "listing": {
      if (plan.intent === "TITLE_STRUCTURE") add("LISTING_ANALYST", { reason: "Your objective is about the title." });
      if (plan.intent === "DESCRIPTION_WEAKNESSES") {
        add("LISTING_ANALYST", { reason: "Your objective is about the description." });
        add("PSYCHOLOGY_ANALYST", { reason: "Description weaknesses include trust and persuasion gaps." });
      }
      if (plan.intent === "LISTING_PSYCHOLOGY") {
        add("PSYCHOLOGY_ANALYST", { reason: "Your objective is about listing psychology." });
        add("LISTING_ANALYST", { reason: "Psychology depends on the title and content structure." });
      }
      if (plan.intent === "IMAGE_CONCEPTS" || flags.images || flags.full) add("CREATIVE_ANALYST", { reason: "Your objective asks about images." });
      if (flags.full) {
        add("LISTING_ANALYST", { reason: "You asked for a full listing review." });
        add("PSYCHOLOGY_ANALYST", { reason: "You asked for a full listing review." });
      }
      add("REVIEW_ANALYST", flags.reviews ? { reason: "Your objective mentions reviews." } : { required: false, condition: "reviews", reason: "Captured reviews show buyer objections the listing should answer." });
      break;
    }
    case "store":
      add("OWN_BUSINESS_ANALYST", { reason: "Your objective is about your own store." });
      add("EVIDENCE_AUDITOR", { wave: 3, reason: "Sales figures are checked against your Seller Hub evidence." });
      break;
    case "facts":
      if (plan.factRequests.some((f) => f.subject === "own") || flags.own) {
        add("OWN_BUSINESS_ANALYST", { reason: "You asked about your own store's figures." });
        add("EVIDENCE_AUDITOR", { wave: 3, reason: "Requested figures are checked against your evidence." });
      }
      break;
    default:
      break;
  }

  const candidateRoles = new Set(c.map((x) => x.role));
  const skipped: SkippedAgent[] = AGENT_ROLES.filter((r) => r !== "ARBITRA_CORE" && !candidateRoles.has(r)).map((role) => ({ role, reason: skipReason(role, kind, plan, flags) }));
  const tools = new Set<AnalystToolId>();
  for (const cand of c) for (const t of registry.get(cand.role)!.policy.tools) tools.add(t);
  // ARBITRA CORE reads the product case files (baseline verdicts) and own-store facts it was asked for
  if (productIds.length || kind === "portfolio") for (const t of ["getProductIntelligence", "getImportedEvidence", "getSignals"] as const) tools.add(t);
  if (plan.factRequests.some((f) => f.subject === "own")) tools.add("getOwnBusinessPerformance");
  for (const t of tools) if (!c.some((x) => registry.get(x.role)!.policy.tools.includes(t)) && !(CORE_POLICY.tools as readonly string[]).includes(t)) throw new Error(`Route requested an undeclared tool: ${t}`);
  return { kind, intent: plan.intent, lead, candidates: c, skipped, productIds, sellerKeys: plan.sellerKeys.slice(0, 6), tools: [...tools], flags };
}

function skipReason(role: AgentRole, kind: RouteKind, plan: AnalystPlan, flags: RouteFlags): string {
  if (kind === "help") return "No analysis was requested.";
  if (kind === "clarify") return "Waiting for you to say which product or seller you mean — no agent runs on a guess.";
  const listingRole = role === "LISTING_ANALYST" || role === "PSYCHOLOGY_ANALYST" || role === "CREATIVE_ANALYST";
  switch (kind) {
    case "product":
      if (role === "SELLER_ANALYST") return "No competing seller was named — competitor concentration is covered by the Market Analyst.";
      if (role === "CREATIVE_ANALYST") return "No image or photo work was asked for.";
      if (listingRole) return "This is a sourcing decision, not listing copy — mention the listing or title to involve it.";
      break;
    case "compare":
      if (role === "SELLER_ANALYST") return "No competing seller was named.";
      if (listingRole) return "A comparison decides which product to source; listing copy is reviewed per product.";
      break;
    case "domain":
      return `Only a ${plan.intent === "PROFIT_ANALYSIS" ? "profit" : "risk"} question was asked — this angle isn't needed to answer it.`;
    case "portfolio":
      if (listingRole) return "Portfolio questions rank products; listing content is reviewed one product at a time.";
      if (role === "OWN_BUSINESS_ANALYST") return flags.own ? "Your own-store results are answered by asking about your store directly." : "The ranking uses your product evidence; ask about your store to involve it.";
      if (role === "SELLER_ANALYST") return "No seller-level question in this objective.";
      return `Not needed for “${INTENT_LABELS[plan.intent]}”.`;
    case "seller":
      return role === "EVIDENCE_AUDITOR" ? "Always runs for seller questions." : "The objective is about a competing seller, not whether to source a product.";
    case "listing":
      if (role === "EVIDENCE_AUDITOR") return "No buying verdict is given — listing suggestions are drafts you review and apply yourself.";
      return listingRole ? "Not needed for this listing question." : "The objective is about listing content, not whether to source the product.";
    case "store":
      return "The objective is about your own store's results, not a product or seller.";
    case "facts":
      return "Nothing in the objective needs this angle — requested facts are answered from your evidence or stated as unavailable.";
  }
  return `Not relevant to “${INTENT_LABELS[plan.intent]}”.`;
}

const CONDITION_SKIP: Record<EvidenceCondition, string> = {
  always: "",
  reviews: "No captured reviews for these products — nothing for it to assess.",
  seasonal: "No seasonal window drives these products' timing (evergreen or no seasonal fit).",
  own: "None of your Seller Hub data is linked to these products.",
  listing: "No listing analysis is available for this product.",
  sellers: "No seller from your research matched.",
};

/** Evidence-based selection for one wave: optional agents run only when there's evidence for them. */
export function confirmCandidates(cands: RouteCandidate[], data: AnalystData, productIds: string[], plan: AnalystPlan): { selected: RouteCandidate[]; skipped: SkippedAgent[] } {
  const focus = data.dossiers.filter((d) => productIds.includes(d.productId));
  const has: Record<EvidenceCondition, boolean> = {
    always: true,
    reviews: focus.some((d) => Boolean(d.evidence?.reviews)),
    seasonal: focus.some((d) => Boolean(d.seasonal?.best) && !d.seasonal?.evergreen),
    own: focus.some((d) => Boolean(d.evidence?.ownSales || d.ownListing)) || Boolean(plan.aboutOwnStore && data.ownBusiness?.hasData),
    listing: data.listings.some((l) => productIds.includes(l.productId)),
    sellers: data.sellers.length > 0,
  };
  const selected: RouteCandidate[] = [];
  const skipped: SkippedAgent[] = [];
  for (const c of cands) {
    if (c.required || has[c.condition]) selected.push(c);
    else skipped.push({ role: c.role, reason: CONDITION_SKIP[c.condition] });
  }
  return { selected, skipped };
}
