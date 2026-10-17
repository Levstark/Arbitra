import { buildCase, type ProductCase } from "@/lib/analyst/case";
import type { AnalystData } from "@/lib/analyst/data";
import type { ProductDossier } from "@/lib/analyst/dossier";
import type { AnalystPlan, AnalystToolId } from "@/lib/analyst/planner";
import { EvidencePool } from "@/lib/analyst/provenance";
import type { AnalystConfidence, Contradiction, Statement } from "@/lib/analyst/types";
import { authorize, authorizeTool, type AgentPolicy, type Capability } from "./permissions";
import type { AgentClaim, AgentResult, AgentRole, AgentStance, AgentSubject, AgentTask, AuditReport } from "./types";

/**
 * The sandbox every agent runs in (pure).
 *
 * Agents never touch the database, the network or the user's accounts. ARBITRA CORE loads the
 * user's data ONCE through the Phase 6 analyst tools, freezes it, and each agent sees it only
 * through this context: every read is checked against the agent's declared tools, every action
 * against its capabilities, and what it actually used is recorded on its result. An agent gets
 * its own evidence pool, so the Evidence Auditor can tell which evidence it really produced.
 */

/** What a specialist returns. The runner adds identity, timing, status and provenance. */
export interface AgentOutput {
  verdict: string | null;
  stance: AgentStance;
  headline: string;
  subjects: AgentSubject[];
  findings: Statement[];
  claims: Array<Omit<AgentClaim, "id"> & { id?: string }>;
  risks: Statement[];
  missing: Statement[];
  assumptions: string[];
  contradictions: Contradiction[];
  nextAction: Statement | null;
  /** Optional: the runner computes it from the cited evidence when omitted. */
  confidence?: AnalystConfidence;
  /** Lead agents: products for the next wave. */
  shortlist?: string[];
  /** Evidence Auditor only. */
  audit?: AuditReport;
}

export interface AgentDefinition {
  role: AgentRole;
  policy: AgentPolicy;
  /** A failure of a critical agent stops ARBITRA CORE from giving a positive verdict. */
  critical: boolean;
  run(ctx: AgentContext, task: AgentTask): AgentOutput | Promise<AgentOutput>;
}

export interface AgentEnvironment {
  plan: AnalystPlan;
  data: AnalystData;
}

/** Which slice of the data bundle each read-only tool provides. */
/** Least privilege: the AnalystData fields each declared tool unlocks for an agent. */
export const TOOL_FIELDS: Record<AnalystToolId, Array<keyof AnalystData>> = {
  getProductIntelligence: ["dossiers"],
  compareProducts: ["dossiers"],
  searchProducts: ["dossiers", "portfolioSize"],
  getMarketPulse: ["dossiers", "portfolioSize"],
  getProfitAnalysis: ["dossiers"],
  getProductRisks: ["dossiers"],
  getReviewIntelligence: ["dossiers"],
  getHistoricalChanges: ["dossiers"],
  getImportedEvidence: ["dossiers"],
  getSignals: ["dossiers"],
  getListingPsychology: ["listings"],
  getCreativeRecommendations: ["creative"],
  getSeasonalOpportunities: ["seasonal"],
  getSellerIntelligence: ["sellers"],
  compareSellers: ["sellers", "sellerComparison"],
  searchSellers: ["sellerTrends", "catalogSellers"],
  getOwnBusinessPerformance: ["ownBusiness", "ownStoreExtras"],
  getWatchlist: ["watchlist"],
  getBrowserEvidence: ["captures"],
  getExternalEvidence: ["external"],
  getOpportunityRadar: ["radar"],
};

/** Recursively freeze the shared data so no agent can change what another agent sees. */
export function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== "object" || value instanceof Date || seen.has(value as object)) return value;
  seen.add(value as object);
  for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v, seen);
  if (value instanceof Map || value instanceof Set) return value;
  return Object.freeze(value);
}

export class AgentContext {
  readonly pool: EvidencePool;
  private readonly tools = new Set<AnalystToolId>();
  private readonly caps = new Set<Capability>();
  private readonly cases = new Map<string, ProductCase>();
  private readonly peers: readonly AgentResult[];

  constructor(
    readonly policy: AgentPolicy,
    readonly task: AgentTask,
    private readonly env: AgentEnvironment,
    opts: { pool?: EvidencePool; peers?: readonly AgentResult[] } = {},
  ) {
    this.pool = opts.pool ?? new EvidencePool(env.data.now);
    this.peers = opts.peers ?? [];
  }

  get role(): AgentRole {
    return this.policy.role;
  }
  get now(): Date {
    return this.env.data.now;
  }
  get plan(): AnalystPlan {
    return this.env.plan;
  }
  get settings() {
    return { currency: this.env.data.currency, minMarginPct: this.env.data.minMarginPct, minProfit: this.env.data.minProfit };
  }

  /** Check (and record) a capability before using it. Throws PermissionDeniedError. */
  use(capability: Capability): void {
    authorize(this.policy, capability);
    this.caps.add(capability);
  }

  /**
   * A view of the data bundle limited to the given tools (each must be declared by the agent).
   * Fields no listed tool provides are empty — the agent can't see them.
   */
  data(tools: AnalystToolId[]): AnalystData {
    this.use("read_evidence");
    const allowed = new Set<keyof AnalystData>(["now", "currency", "minMarginPct", "minProfit", "catalogProducts", "toolRuns"]);
    for (const t of tools) {
      authorizeTool(this.policy, t);
      this.tools.add(t);
      for (const f of TOOL_FIELDS[t]) allowed.add(f);
    }
    const d = this.env.data;
    return {
      now: d.now,
      currency: d.currency,
      minMarginPct: d.minMarginPct,
      minProfit: d.minProfit,
      catalogProducts: d.catalogProducts,
      toolRuns: d.toolRuns,
      dossiers: allowed.has("dossiers") ? d.dossiers : [],
      portfolioSize: allowed.has("portfolioSize") ? d.portfolioSize : 0,
      seasonal: allowed.has("seasonal") ? d.seasonal : null,
      sellers: allowed.has("sellers") ? d.sellers : [],
      sellerComparison: allowed.has("sellerComparison") ? d.sellerComparison : null,
      sellerTrends: allowed.has("sellerTrends") ? d.sellerTrends : [],
      ownBusiness: allowed.has("ownBusiness") ? d.ownBusiness : null,
      ownStoreExtras: allowed.has("ownStoreExtras") ? d.ownStoreExtras : null,
      listings: allowed.has("listings") ? d.listings : [],
      creative: allowed.has("creative") ? d.creative : [],
      watchlist: allowed.has("watchlist") ? d.watchlist : [],
      catalogSellers: allowed.has("catalogSellers") ? d.catalogSellers : [],
      captures: allowed.has("captures") ? d.captures : [],
      external: allowed.has("external") ? d.external : null,
      radar: allowed.has("radar") ? d.radar : null,
    };
  }

  /** The product case files for this task's products (getProductIntelligence). */
  products(): ProductDossier[] {
    const d = this.data(["getProductIntelligence"]);
    return this.task.productIds.map((id) => d.dossiers.find((x) => x.productId === id)).filter((x): x is ProductDossier => Boolean(x));
  }

  /** Phase 6 product case (verdict, cross-analysis, contradictions, confidence) in this agent's pool. */
  caseFor(d: ProductDossier): ProductCase {
    this.use("analyse");
    let c = this.cases.get(d.productId);
    if (!c) {
      c = buildCase(d, this.pool, this.env.data);
      this.cases.set(d.productId, c);
    }
    return c;
  }

  /** Other agents' structured results — only for wave-3 agents that were given them (the Evidence Auditor). */
  peerResults(): readonly AgentResult[] {
    this.use("read_evidence");
    return this.peers;
  }

  usage(): { tools: AnalystToolId[]; capabilities: Capability[] } {
    return { tools: [...this.tools], capabilities: [...this.caps] };
  }
}
