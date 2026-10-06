import { ANALYST_TOOL_IDS, type AnalystToolId } from "@/lib/analyst/planner";
import type { AgentRole } from "./types";

/**
 * Agent permissions (pure).
 *
 * Agents may analyse, compare, calculate, read the user's existing Arbitra evidence and own-
 * store data, recommend and draft. Everything that acts on the outside world is FORBIDDEN and
 * can't be granted by configuration: buying, ordering, changing live listings, messaging
 * customers, reading passwords or payment details, bypassing authentication, marketplace
 * restrictions or CAPTCHA/anti-bot systems, and making outbound requests.
 *
 * Future capabilities are designed in as "approval required" — listed, but never granted in
 * this phase; enabling one later needs an explicit per-action user approval path.
 */

export const ALLOWED_CAPABILITIES = ["analyse", "compare", "calculate", "read_evidence", "read_own_store", "recommend", "draft"] as const;
export type AllowedCapability = (typeof ALLOWED_CAPABILITIES)[number];

export const FORBIDDEN_CAPABILITIES = [
  "purchase",
  "submit_order",
  "modify_listing",
  "message_customer",
  "read_credentials",
  "read_payment",
  "bypass_auth",
  "bypass_marketplace_restrictions",
  "solve_captcha",
  "external_request",
] as const;
export type ForbiddenCapability = (typeof FORBIDDEN_CAPABILITIES)[number];

/** Possible later, only behind explicit per-action user approval. NONE are granted in Phase 7. */
export const APPROVAL_REQUIRED_CAPABILITIES = ["add_to_watchlist", "create_alert", "export_report"] as const;
export type ApprovalCapability = (typeof APPROVAL_REQUIRED_CAPABILITIES)[number];

export type Capability = AllowedCapability | ForbiddenCapability | ApprovalCapability;

export const CAPABILITY_LABELS: Record<Capability, string> = {
  analyse: "Analyse evidence",
  compare: "Compare options",
  calculate: "Calculate (profit, scores)",
  read_evidence: "Read your Arbitra evidence",
  read_own_store: "Read your own-store data",
  recommend: "Recommend",
  draft: "Create drafts (never published)",
  purchase: "Buy products",
  submit_order: "Submit marketplace orders",
  modify_listing: "Change live listings",
  message_customer: "Message customers",
  read_credentials: "Read passwords",
  read_payment: "Read payment information",
  bypass_auth: "Bypass authentication",
  bypass_marketplace_restrictions: "Bypass marketplace restrictions",
  solve_captcha: "Bypass CAPTCHA / anti-bot systems",
  external_request: "Call outside services",
  add_to_watchlist: "Add to watchlist (future, needs your approval)",
  create_alert: "Create alerts (future, needs your approval)",
  export_report: "Export reports (future, needs your approval)",
};

export class PermissionDeniedError extends Error {
  readonly code = "AGENT_PERMISSION_DENIED";
  constructor(
    readonly role: AgentRole,
    readonly action: string,
    reason: string,
  ) {
    super(`${role} may not ${action}: ${reason}`);
    this.name = "PermissionDeniedError";
  }
}

export interface AgentPolicy {
  role: AgentRole;
  capabilities: readonly Capability[];
  tools: readonly AnalystToolId[];
}

const isForbidden = (c: string): c is ForbiddenCapability => (FORBIDDEN_CAPABILITIES as readonly string[]).includes(c);
const isApproval = (c: string): c is ApprovalCapability => (APPROVAL_REQUIRED_CAPABILITIES as readonly string[]).includes(c);
const isAllowed = (c: string): c is AllowedCapability => (ALLOWED_CAPABILITIES as readonly string[]).includes(c);

/** Reject an agent definition that asks for anything beyond read/analyse/recommend. */
export function validatePolicy(policy: AgentPolicy): void {
  for (const c of policy.capabilities) {
    if (isForbidden(c)) throw new PermissionDeniedError(policy.role, c, "this capability is forbidden for every agent");
    if (isApproval(c)) throw new PermissionDeniedError(policy.role, c, "this capability needs a user-approval path that doesn't exist yet");
    if (!isAllowed(c)) throw new PermissionDeniedError(policy.role, c, "unknown capability");
  }
  for (const t of policy.tools) if (!(ANALYST_TOOL_IDS as readonly string[]).includes(t)) throw new PermissionDeniedError(policy.role, `use tool ${t}`, "not a registered read-only analyst tool");
}

/** Runtime check for one capability. */
export function authorize(policy: AgentPolicy, capability: Capability): void {
  if (isForbidden(capability)) throw new PermissionDeniedError(policy.role, capability, "forbidden for every agent");
  if (isApproval(capability)) throw new PermissionDeniedError(policy.role, capability, "requires your explicit approval, which isn't available in this phase");
  if (!policy.capabilities.includes(capability)) throw new PermissionDeniedError(policy.role, capability, "not granted to this agent");
}

/** Runtime check for one data tool. */
export function authorizeTool(policy: AgentPolicy, tool: AnalystToolId): void {
  if (!policy.tools.includes(tool)) throw new PermissionDeniedError(policy.role, `read ${tool}`, "this agent didn't declare that tool");
}

/**
 * Side effects. Agents never act on the outside world: every action is refused here — forbidden
 * actions permanently, approval-required ones until a user-approval flow exists.
 */
export function requestAction(policy: AgentPolicy, action: Capability): never {
  authorize(policy, action);
  throw new PermissionDeniedError(policy.role, action, "agents only analyse and recommend — they never perform actions");
}

const AUTONOMOUS_ACTION = /\b(i|we|arbitra|the agent)\s+(have\s+|has\s+|will\s+|just\s+)?(bought|purchased|ordered|placed (an|the) order|updated (your|the) listing|changed (your|the) listing|re-?listed|messaged|emailed|contacted (the|your) (buyer|customer)s?|logged in|entered your password|paid)\b/i;

/** Recommendations must be things the USER chooses to do — never claims that an agent acted. */
export function checkRecommendation(text: string): { ok: boolean; violation: string | null } {
  const m = text.match(AUTONOMOUS_ACTION);
  return m ? { ok: false, violation: m[0] } : { ok: true, violation: null };
}
